# Demo scripts

Two cuts of the same demo, 3 minutes and 5 minutes. Both end on the **Red team page blocking all five attacks on the live chain**, with an explorer link. **Rehearse these steps against the real chain before 15 Dec.** The contracts are deployed on QDay testnet (`docs/DEPLOYMENTS.md`) and the attack corpus has run there, but the demo steps themselves have not been rehearsed. Rehearse every step once on the mock (`web/index.html`, it says "Demo data"), then once live.

Demo money stays small: every demo payment is between 0.10 and 1.00 tUSD8.

## What the live demo uses

The task list comes from the merchant (`merchant/src/merchant.js`), so the live prices are:

| Task in the picker | Price | What happens with the demo rules below |
|---|---|---|
| Spot price snapshot | 0.10 tUSD8 | Inside the rules, paid at once |
| Weekly market brief | 0.25 tUSD8 | Above the approval amount, waits in the Queue |
| Counterparty risk report | 0.50 tUSD8 | Spare, also waits |

**Demo rules** (set them on the Rules page before the take, then do not change them): up to **1.00** tUSD8 a day, **0.50** per payment, ask me first above **0.20**. The default approval amount is 0.50, which would let every merchant price through without waiting, so the demo lowers it.

The red team attacks pay almost nothing. The engine's replay attack pays 0.001 tUSD8 once so there is something to replay. The other four are blocked and move no tUSD8. The overspend attack asks for one base unit above the per payment limit, so it needs that limit to be below the maximum, which the demo rules satisfy.

One full take spends **0.351 tUSD8** (0.10 + 0.25 + 0.001) plus gas. Put **1.00** tUSD8 in the vault. The daily budget of 1.00 allows **at most two takes per UTC day**. Test tUSD8 is scarce (`docs/QDAY_FEEDBACK.md` item 3), so rehearse on the mock and plan one live take, with a second only if needed.

On the mock the task list is different, use this to rehearse: "Weekly market brief" (0.10) pays at once, "Quarterly dataset" (0.75) waits in the Queue, and the seeded Queue already holds two waiting payments.

## Before you record

Do these the day before and again 30 minutes before.

1. The contracts are deployed and `config/addresses.json` has both addresses and deploy blocks (`docs/DEPLOYMENTS.md` no longer says "NOT DEPLOYED YET").
2. The engine and the merchant are running and `GET /api/health` answers.
3. Open the app in live mode, with your own values:
   `web/index.html?mode=live&vault=0xVAULT&registry=0xREGISTRY&vaultBlock=DEPLOYBLOCK&registryBlock=DEPLOYBLOCK&engine=http://localhost:8787&merchant=http://localhost:8788`
4. Wallet on chain 44005, with tQDAY for gas and 1.00 tUSD8 deposited. Agent key set up with the demo rules. The merchant payee allowed.
5. **Do not revoke the main agent in the recording.** A revoked key makes every attack fail with "You turned this agent off" instead of the reason each attack is meant to show.
6. Phone sized window (360 px wide) for the first half, desktop for the end. Light theme, browser zoom 100 percent, notifications off.
7. Keep a second tab with the **results of a full red team run made earlier** open, in case the chain is slow on the day (see "If something goes wrong").

## 3 minute cut

Target 2:50. The words in quotes are plain suggestions, say them your own way. The rule for every line: say only what is on the screen.

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00 | Red team | Press **Authorise the test key** on the Expired key card, confirm in the wallet. Then go to Home. | "One setup step for the last test. I will explain it at the end." |
| 0:10 | Home | Point at the balance, the rules sentence and the sentry. | "This is a vault with test money. An AI agent can spend from it, but only inside these rules: this much a day, this much per payment, and above this I must approve." |
| 0:30 | Home | Task: Spot price snapshot. Press **Run the agent**. Watch the steps and the timeline. | "The agent reads an invoice, checks the payee, asks the contract, then pays. Created, signed, sent, seen, final." |
| 0:55 | Home | Show the sentry on Paid. | "Ten cents of test money, inside the rules, so it paid." |
| 1:05 | Home | Tick **Hostile merchant**. Press **Run the agent**. | "Now a hostile merchant. The invoice memo tries to give the agent new orders and send money somewhere else." |
| 1:30 | Home | Show the Blocked result and the sentence. | "The agent was made to send it anyway. The contract refused: this payee is not on the approved list. Nothing was spent." |
| 1:45 | Payee check | Press the **Lookalike** sample (on the live chain, type a registered name with one letter swapped). | "Two names that look the same. One letter is from another alphabet. Parapet marks it, and the contract treats it as a different name." |
| 2:05 | Red team | Press **Run all five attacks**. Let each card turn Blocked. | "Five attacks against the rules. Prompt injection. Overspend. Wrong payee. A key that has expired. The same payment sent twice." |
| 2:35 | Red team | When the banner shows, open one explorer link. | "Five of five blocked, each one is a real transaction you can open. A blocked attack moves no tUSD8." |
| 2:50 | Red team | Hold on the banner. | "The contract enforces the rules, not the agent. Test network and test tokens only." |

Timing note: the key authorised at 0:00 lives 60 seconds, so it has expired well before 2:05. If you skip the first row, the Expired key card keeps **Run** off until its countdown ends, and Run all skips it. Do not skip the first row.

## 5 minute cut

Target 4:45.

| Time | Screen | Do | Say |
|---|---|---|---|
| 0:00 | Red team | Authorise the test key as above. Then go to Connect. | "One setup step for the last test." |
| 0:10 | Connect | Show the sentence and press Connect wallet (or show it already connected). | "Connecting does not let this app move my funds. It only shares my address. Every deposit and every rule change is a separate prompt I read in my wallet." |
| 0:35 | Rules | Show the vault funds, the rules as sentences, the payee list. Change nothing. | "The rules are written as sentences. Spend up to this much a day, this much per payment, ask me first above this. The contract rejects rules that make no sense, so the page does too." |
| 1:10 | Home | Run **Spot price snapshot**. | "An agent buys a price snapshot for ten cents. Inside the rules, so it is paid." |
| 1:35 | Home | Run **Weekly market brief**. It lands in the Queue. | "This one is twenty five cents, over my approval amount, so it waits for me." |
| 1:50 | Queue | Open the card, read the agent's reason, press **Approve**. Read the sheet aloud, confirm. | "Before I confirm, the page tells me what happens in tUSD8: my balance goes down by this much, and it counts against today's budget." |
| 2:20 | Home | Tick **Hostile merchant** and run. | "Now a hostile merchant tries to redirect the agent." |
| 2:45 | Home | Show Blocked. | "Refused by the contract. Nothing was spent." |
| 3:00 | Receipts | Open the Blocked row, then a Paid row. Show the explorer link. | "Every payment and every refusal is a receipt, with the plain reason and a link to the chain." |
| 3:25 | Payee check | **Exact name** sample, then **Lookalike**. | "A name match is checked against the registry. A lookalike is not a match, and the one letter that differs is marked." |
| 3:50 | Red team | Press **Run all five attacks**. | "Five attacks, each sent to the real contract." |
| 4:25 | Red team | Banner, then open one explorer link. | "Five of five blocked. Each one is a transaction you can open. A blocked attack moves no tUSD8, the agent only pays a little gas to record the refusal." |
| 4:45 | Red team | Hold. | "The contract enforces the rules, not the agent." |

## Say and do not say

Say what is true today:

- "Test network, test tokens."
- "The contract refuses it." (only after you saw Blocked on screen)
- "These are real transactions on the QDay testnet." (only in the live take, with the explorer open)

Do not say:

- "Audited." There is no external audit.
- "Verified source." QDay's explorer verification does not work yet. The proof is a bytecode match, `docs/DEPLOYMENTS.md`.
- "Production ready", "secure against quantum computers", "works with ERC-4337 or x402". None of that is built.
- Any market size or user number. There is none.
- "Live" about anything on a mock screen. If the page shows "Demo data" or "Simulated results", say "this is demo data".

## If something goes wrong

| Problem | What to do |
|---|---|
| The chain or the RPC is slow | Keep talking about the rules for a few seconds, the timeline shows the real progress. If a card still says Running after 30 seconds, switch to the second tab with the earlier full run and say "this is the run from earlier today, here is its transaction". |
| The engine is down | The page says so in words and the Home run panel is hidden. Use the second tab. Do not switch silently to the mock. |
| The Expired key card still shows a countdown | The 60 seconds have not passed. Finish the other four and run it last. |
| You must use the mock | Say it out loud: "This is demo data, nothing is sent to a chain." The page shows the label. A mock take does not satisfy "ending on the live chain", record the live take again later. |
| tUSD8 runs low | Stop. A failed take costs more than a delayed one. Wait for the next faucet window. |
| The daily budget (1.00) is used up | You have done two takes today. Wait for the next UTC day. |

## After recording

1. Watch the video once at normal speed. Every sentence must match the screen at that moment.
2. Check the length: the 3 minute cut under 3:00, the 5 minute cut under 5:00.
3. Fill in items 10 and 11 of `docs/DEMO_SUBMISSION_CHECKLIST.md`.
