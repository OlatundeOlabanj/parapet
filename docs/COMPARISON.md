# How Parapet differs from similar entries

Written from each project's own public README. If a row is wrong, tell us and we will fix it. Several projects here solve a neighbouring problem, not the same one. Credit where it is due: all of them are real work on the same hard question, how to let software pay without trusting it blindly.

| Topic | Parapet | What others state in their READMEs |
|---|---|---|
| Name and address check at the moment of payment | On chain: the vault asks the registry, a mismatch blocks. Look-alike names (legal-word differences, mixed alphabets) are detected and explained. | Other entries also keep a payee registry. Some match names exactly among vendors the owner approved; some add a hold when a payee changes address. |
| Payee changes address | The vault pays only addresses the owner allowed, so a moved name does not move money. We do not yet add a time hold on the name itself. A "moved recently" flag is planned. | Some entries delay a changed payout address for 24 to 48 hours. That is a good idea we want to match. |
| Limits on spending | Daily budget, per payment cap, approval threshold, expiry, revoke; queue with a 24 hour approval window | Similar limits appear in several entries. |
| Large payments and a stolen owner key | Hash lock (one-time code per large approval or withdrawal), built, deployed and tested live; reviewed by AI reviewers only, not a human audit | Several entries wait for an owner approval; we did not find a one-time-code second factor. |
| Quantum | Honest scope: the chain cannot verify ML-DSA yet. Payee statements signed with ML-DSA-65 and checked off chain against an on-chain key hash (an optional on chain attestation for one demo payee is live; the chain does not verify ML-DSA in the payment path). | Some entries sign or seal with ML-DSA-65 and check it off chain too. We say plainly what that does and does not protect. |
| Proof | `integration/judge-rerun.sh` re-reads 60 live transactions and matches 13 of 13 cases. Proof page reads the chain. Bytecode match script. | Some entries link every transaction of a large test set; some ship evidence files. 187 hostile attempts run on the current vault (our own attacks, not an outside audit). |
| Tests | See `README.md` for current counts: contracts (fuzz and invariants), engine, SDK, web unit, browser checks, docs checks | Counts vary by entry. |
| Exactly once | Idempotency keys, nonce manager, restart recovery, injected-failure tests | Not the focus of most entries. |
| Scope | Confirmation of Payee, Invoice and batch checks are not built. | Others focus on invoice cancellation, checkout gateways, agent allowance, or signature schemes. |

We do not claim regulatory compliance. In the EU, Verification of Payee already requires a name check before a transfer is authorised (from 9 Oct 2025 in the euro area); Parapet is the same idea on a stablecoin rail, as a testnet prototype.
