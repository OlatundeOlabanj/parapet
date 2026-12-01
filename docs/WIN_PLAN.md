# Win plan (private, controller). Remove before the repo goes public, with the other private files.

Written 26 Nov 2026. Facts here are from this repo or from the sources named. Nothing in it is a promise about the result.

## 1. Where we stand against the eight judging sections

Scored by us, honestly, 1 to 5. A 5 means we could defend it with evidence on the call. This is a guess about how judges may read us, not a prediction.

| Section | Now | Evidence we have | Gap | What closes it | Owner | By |
|---|---|---|---|---|---|---|
| Innovation and originality | 4 | Name against address check with a look-alike flag, a payee shield, a refusal that leaves an on-chain reason, the hash lock | Others also say "agent spending limits", so we must lead with the payee check, not the caps | Open every pitch with Confirmation of Payee. The caps are the second sentence | Controller | now |
| UX and presentation | 3 | 494 browser checks, plain words everywhere, a guided tour, a proof page | Nobody outside the team has used it. Palette work is on hold | Three outside testers use it on a phone. Publish the palette and apply it. One screen recording per flow | Owner and Builder 3 | 5 Dec |
| Technical quality and platform integration | 4 | 261 contract tests, fuzz and invariants, bytecode match proof, verified source on the explorer, live run 12 of 12 | The hash lock vault is not deployed. No external audit. Slither not yet run on the lock | Builder 1 review, Slither, second deploy, rerun the live integration on the new vault | Builder 1, controller, owner | 1 Dec |
| Real-world utility and market potential | 3 | The check is the same idea banks already must offer (see 2) | We have no real user. No named buyer | Two or three real people or small businesses try it with test tokens and say what they would pay for. Quote them (with permission) | Owner | 8 Dec |
| Safety, trust and controls | 4 | Twelve ordered checks, five attacks refused on chain, 24 hour approval window, honest limits section | Owner key theft is only covered above the lock amount. No external audit | State it plainly. Show the stolen owner key attack on the red team page | Builder 2 (T2.23b) | 3 Dec |
| Demo | 3 | A 59 second recording of the demo mode, a live run | The final demo must be live and must run on the real chain, with the lock | Record the real-chain demo. Rehearse three times, once with a different presenter | Controller, owner | 8 Dec |
| Documentation | 4 | README with rubric headings, 12 doc checks, diagrams, a decision log | Long. A judge has five minutes | A one page "Start here" at the top: what it is, what to click, what is not done | Builder 3 or controller | 6 Dec |
| Ecosystem contribution, reusable open source SDKs | 3 | SDK, MCP server plan, engine, a payee check anyone can call | Nothing is published outside this repo | After 8 Dec: make the repo public, add a short "use the payee check in 10 lines" example, offer a pull request to the QDay starter kit | Controller | 9 Dec |

Biggest levers in order: (1) a real-chain live demo that never fails, (2) the hash lock deployed and visible, (3) someone outside the team using it, (4) the one page "Start here".

## 2. The real-world argument, with a source

The European Union now requires banks to check that the payee's name matches the account number before a payment is authorised. The requirement applies from 9 October 2025 in the euro area, and from 9 July 2027 for providers outside it. The check gives a match, close match or no match result, and a payer can still go ahead after a close match or no match. Source: [PwC Legal, Verification of Payee under the EU Instant Payments Regulation](https://legal.pwc.de/en/news/articles/verification-of-payee-requirements-vop-under-the-eus-instant-payments-regulation-ipr).

Use it like this, and no further: "Banks are now required to confirm the payee's name before money moves. Stablecoin payments have nothing like it. Parapet is that check, on chain." Do not say Parapet meets any regulation. It does not claim to.

## 3. The pitch in three lengths

Say only what is true on the screen.

- **One breath (for the first line of any post or answer):** "Parapet checks who you are paying before the money moves, then caps how much."
- **30 seconds:** "Today a stablecoin payment goes to an address, and nobody checks the name on the invoice. Parapet checks the name against a registry and the address against your own list, flags a look-alike address, and only then lets an agent pay, inside a daily budget. Anything large waits for you, and with the hash lock a stolen signing key still cannot approve it. It is all on a test network and the refusals are on chain."
- **90 seconds:** the 30 seconds, then the five attacks refused on the red team page, then the proof page and the limits.
- **4 minutes:** `docs/FINALS_PLAYBOOK.md`, run of show.

For a non-technical judge: "It is the check your bank does when it says the name does not match, for crypto payments, and a spending limit an AI cannot get around."

## 4. Hash lock questions to add to the Q and A (honest answers)

1. **Is the hash lock just a password?** It works like a list of one time passwords. Each code is used once, in order, and the chain only stores a fingerprint, so seeing one code does not reveal the next. It is not secret from you: whoever has the file can approve large payments, so it must be kept offline.
2. **What if I lose the codes?** Large amounts cannot move until the lock is used up and replaced, so keep a copy offline. That is a real cost and we say so on the screen.
3. **Does it protect against a quantum computer?** The codes use keccak, which Shor's algorithm does not break. The owner's signing key is still an ordinary key, so we do not claim the vault is quantum safe. QDay confirmed on 26 Nov that native ML-DSA-65 accounts are planned for Q2 2027 and there is no verifier to call today.
4. **What does it not protect?** Amounts below the lock amount, and an attacker who has the codes file. A person who sets the lock amount too high protects little.
5. **Why not a multisig?** A multisig needs a second wallet and a second signer. The lock needs only a file you keep offline, so it suits one person or a small business. A multisig is the stronger option for a team and is complementary.
6. **A competitor says it signs with ML-DSA-65. Why not you?** They check the signature off chain against a key hash stored on chain, so the chain itself does not verify it. We do not claim what we cannot verify on chain. When QDay ships a verifier we will use it.

## 5. Risk register (what can lose us the win, and what we do)

| Risk | Likelihood | Effect | What we do |
|---|---|---|---|
| Live demo fails on the day (RPC down, wallet issue) | Medium | High | Hosted app in demo mode as a labelled fallback, the red team results page with the earlier run and its time, explorer links ready. Say it in one sentence, do not hide it |
| Power cut or internet drops in Lagos at 07:00 on 15 Dec | Medium | High | Power bank for laptop and phone, a charged phone with data on a different carrier as a hotspot, the backup presenter has the link and has done one screen share, join the call at 06:15 |
| No backup presenter | High right now | High | Owner picks one person this week and shares one rehearsal with them |
| Second vault deploy goes wrong | Low | Medium | Reuse the registry, keep the first vault, run the live integration after. The first vault already works |
| The hash lock has a bug | Medium | High | Independent review by Builder 1 and Slither before deploy. If either finds a serious problem and it cannot be fixed by 6 Dec, we ship without the lock and say it is built but not deployed |
| tUSD8 owners change or pause the token | Low | Medium | We read the implementation slot on the day of the demo. Cast commands written for the owner |
| Another team ships a stronger agent wallet (account abstraction, session keys) | Medium | Medium | We do not compete there. We lead with the payee check, which they do not show |
| The idea is copied | Medium | Medium | Keep the repo private until 8 Dec. Make it public with a clear license and date history on submission |
| The owner is exhausted before the call | High | High | The builders and I carry the build. The owner's only jobs are small steps, rest and one rehearsal each on 8, 11 and 14 Dec |
| Organisers add a camera or country rule we missed | Low | High | Owner asks privately for the payout timeline and the camera rule before 1 Dec (see FINALS_PLAYBOOK) |
| A claim in our docs goes beyond what we built | Low | Very high | Doc lint for banned phrases, a last read of every public sentence on 9 Dec |

## 6. Day by day to submission

| Date | Controller | Owner |
|---|---|---|
| 27 Nov | Merge builder reports, hash lock review result | Run the cast storage check. Post the X update. Ask one person to be the backup presenter |
| 28 Nov | Web app pointed at the real vault, live read checks | Faucet claim. Rest |
| 29 Nov | Second deploy runbook ready, commands for the owner | |
| 30 Nov | Owner deploys the second vault (one command at a time), I verify and update config | Run the deploy commands |
| 1 Dec | Live integration on the new vault, red team on the real chain | |
| 2 Dec | Settlement states and relayer merged, README sync | |
| 3 Dec | Stolen owner key attack on the red team page | Find two outside testers |
| 4 to 5 Dec | Hosted demo, outside tester feedback, "Start here" page | Testers use it on a phone |
| 6 Dec | Feature freeze, no new features after this | |
| 6 to 7 Dec | Real-chain demo recording, one 60 second clip for the QDay roundup | First rehearsal, recorded |
| 8 Dec | Make the repo public after removing the private files, fill the BUIDL | Second rehearsal with the backup presenter |
| 9 to 10 Dec | Submit, then recheck every link from a phone on mobile data | |
| 11 Dec | Deadline 08:00 UTC (09:00 Lagos). Do not leave it to the last hour | |
| 12 to 14 Dec | Judging. Keep the explorer and proof pages untouched | Third rehearsal on 14 Dec, sleep |
| 15 Dec | Present at 07:00 Lagos | |

## 7. Things that could make us memorable (small, cheap, honest)

- A "Try to beat Parapet" button on the red team page: a judge types an address and amount and sees the real refusal and its reason on chain.
- A 20 second clip for the Thursday roundup showing one blocked look-alike payee and the explorer log, with the first line "Banks check the name. Stablecoins do not."
- The `cast` one-liners in the README so any judge can reproduce a refusal without our UI.
- A short "What we did not build" list. Judges notice honesty.

## 8. What I need from the owner, in order of value

1. Name a backup presenter and tell me.
2. Ask the organisers privately about the payout timeline and the camera rule.
3. Find two outside testers (a friend, a shop owner, a classmate). One phone, ten minutes each.
4. Rest. The build does not need him awake.


## 27 Nov addition: market frame
See docs/MARKET_FRAME.md (a16z Frontier, 17 Nov 2026). Lead the pitch with the delegation task (agent pays invoices safely), not with payments or quantum. Prepare the five customer questions. Add an audit export as a small build.
