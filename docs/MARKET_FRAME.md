# Market frame from a16z Frontier, 17 Nov 2026 (private pitch notes)

Source: Christian Crowley, "Enterprises need more than payments to put agents to work", a16z Frontier, 17 Nov 2026. The views are those of the quoted a16z personnel, not of a16z. Cite it as a source, not as an endorsement of Parapet.

## What it says that matters to us
- Teams deploying agents talk about **reliability and control** more than payments: "What could an agent access, which actions was it authorized to take, and how could the company verify what happened?"
- **Verifiability** may be a more important blockchain use case than payments, near term: who authorized an action, what limits applied, whether the authority was still valid.
- Quoted from a Jan 2026 survey of 150 IT and security decision-makers: 69% said security concerns were slowing agent adoption; 27% said their identity systems were fully equipped to govern agents at scale. Leading concerns: data leakage and excessive access. (Second-hand figures, say "as quoted by a16z".)
- A blockchain adds value when independent parties need a **shared record of permissions that no single party controls**, or the assets are already on chain.
- The practical test: **"Can a target customer put an agent to work on a task it previously couldn't delegate?"**
- Sell with a task the company wants to delegate but can't yet because of permissions or approval rules. Start with one narrow workflow and take on the integration work yourself.
- Buyers: head of identity or security engineering (CISO sponsor) for a company deploying agents; CTO or agent-platform lead for a software company selling agents to enterprises.
- Warning: "Rising transaction volumes alone don't establish the need for new payment infrastructure." A customer can need better controls without a new way to pay.

## How Parapet answers it
- Parapet is **not a new payment rail**. It is a control layer for the rail the customer already uses (a stablecoin transfer): who may be paid (name and address), how much (budget, cap), what needs a human (approval, hash lock), how to revoke (revoke, expiry), and a record anyone can check (receipts, proof page, judge-rerun).
- The task: **"let an AI agent pay supplier invoices"**. Accounts payable teams cannot delegate it today because a wrong payee or a runaway agent costs real money and cannot be undone. Parapet is the thing that makes it safe enough to delegate.
- The five a16z customer questions, with our answers (for the finals Q and A):
  1. What task does the customer want to delegate, and what prevents it today? Paying invoices and payroll runs by an agent. Today a human must check each payee and approve each payment.
  2. Who owns the workaround and what does it cost? Accounts payable and finance operations staff doing manual payee checks; losses from fake "our bank details changed" mail (BEC).
  3. What would justify adopting a new system? The agent pays within enforced limits and a name check, and anything large waits for a human.
  4. What does adoption require, and how much can we take on? A vault, an allowlist, a registry entry for each supplier. We take on registering names and the audit export. (Not built yet: the audit export. Say "planned".)
  5. What does our approach make possible that existing tools do not? The rules are enforced by the contract at payment time, not by the agent's software, and the record is checkable by anyone without trusting us.
- Honest edge: we are a testnet prototype, with no enterprise pilot, no audit and no customer. Do not imply otherwise.

## Small things this suggests building (cheap, aligned)
1. **Audit export**: download receipts and blocked attempts as CSV and JSON from the owner app and from `/api/proof`, "return a record to its existing audit tools". (Task for Builder 2 or 3.)
2. **Revocation proof**: show in the proof page the time an agent was revoked and the first blocked attempt after it (events already exist).
3. **One-sentence pitch to use first**: "Parapet lets a company hand an AI agent the job of paying invoices without handing it the company's money: the agent can only pay registered names, within limits, and anything big waits for a human."

## QDay article, 23 Nov 2026: "Agent Payments Protocol (AP2) Compared With x402, MPP, ACP" (owner shared the PDF)

The article's frame is four jobs, not competing protocols: (1) is this a legitimate agent (Visa Trusted Agent Protocol, Mastercard Agent Pay), (2) did the user authorize this (AP2 mandates, Verifiable Intent), (3) how does checkout work (ACP, UCP), (4) how does the money move (x402, MPP, card tokens). It says these are layers to combine, and AP2's own site lists accountability as unsettled ("if an agent's purchase goes wrong, who is responsible?").

Use for the pitch (the article is public QDay writing, so it is safe to echo): none of the four jobs answers "is this the payee the user meant, and is the amount inside the owner's limits, at the moment the money moves?" That is Parapet. One line: **AP2 records consent, x402 moves the money, Parapet checks the payee and caps the amount at settlement, on chain.** Our merchant flow already uses the HTTP 402 pattern (C01: 402, pay, receipt, data), so Parapet sits under an x402 style payment rather than competing with it. Do not claim AP2, x402 or MPP support: we have not built or tested either.

## QDay article "ML-DSA Explained" (20 Nov 2026, PDF read 29 Nov)
- ML-DSA-65 sizes: public key 1,952 B, signature 3,309 B (FIPS 204 Table 2). QDay recommends ML-DSA-65 for account and agent keys that hold value for years, -44 where every byte is paid for, -87 when policy demands it. Our PayeeKeys use ML-DSA-65: consistent with their guidance.
- On-chain cost without a precompile: Fireblocks reported an ML-DSA-44 verifier at about 1.23M gas per verification plus about 4.1M gas to deploy each public key once (Sept 2026). Signatory quotes about 3.71M gas for ML-DSA-65. So verifying ONE payee statement on chain is affordable as an optional attestation, not on every payment. Precompiles (EIP-8355 draft) are still drafts.
- The article says other EVM networks set their own fees; do not quote Ethereum gas as Aevum gas.
- Pitch use: "carrying the bytes costs more than checking the math"; we keep the vault free of it and attest once per payee.
