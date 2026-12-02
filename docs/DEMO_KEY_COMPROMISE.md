# If the agent key is stolen

Written by Account 3 for the demo and the submission. The Rules screen and the README show one sentence, computed from the live rules:

> If this agent key is stolen, the most it can move today is X tUSD8, only to approved payees, and you can revoke it in one tap.

This file explains where X comes from, what a thief can and cannot do with the agent key, and, plainly, what Parapet does **not** protect against. It makes no claim about quantum computers. Parapet uses ordinary secp256k1 keys.

## Where X comes from

A payment from the agent key goes through only if every check in the vault passes (`docs/INTERFACES.md` section 3). For a thief the checks that matter are:

1. The agent is not revoked and has not expired.
2. The payee is on the owner's approved list, and the payee's registered name matches.
3. The amount is at most the per payment limit.
4. Today's spending plus the amount is within the daily budget (a fixed UTC day).
5. The vault holds enough tUSD8.
6. If the amount is above the owner's approval amount, the payment **waits** for the owner and moves nothing.

So a thief can send any number of payments, each at most the approval amount, but the total is bounded by the smaller of two numbers: what is left of today's budget, and the vault balance. That is X:

`X = min(daily budget - spent today, vault balance)`

X is 0 when the key is revoked or expired, when no payee is approved, or when the approval amount is 0 (every payment waits for the owner). The code is `Core.blastRadius` in `web/js/core.js`.

**The budget resets at 00:00 UTC.** The sentence says "today". Until you revoke the key, a thief could move up to the daily budget again the next day.

## How the number is tested

`web/tests/unit/blast.test.mjs` plays a thief with the stolen key against the mock vault. He pays the biggest amount the vault will execute, to every approved payee, until it refuses. Then he probes: one more unit, an amount above the approval amount, an unapproved payee. In each state the total he really moved equals the number shown, one more unit is refused, a payment above the approval amount waits and moves nothing, and an unapproved payee gets nothing. States covered: the seeded day, a low balance, no waiting, a small approval amount, every payment waiting, revoked, expired, no approved payee, budget used up, an empty vault, and a grid of 18 combinations. The test fails if the formula ignores the balance or the "every payment waits" case, I checked that by breaking each one.

Honest limit: the thief plays against the **mock** vault, which is checked against the `.sol` interface files but is not the deployed contract. The same test should be run against the real vault after the deploy.

## What a thief with the agent key can do

- Pay approved payees, within the limits above, until X is used.
- Queue payments above the approval amount. They move nothing, but they fill your approval queue until you reject them.
- Send payments that the vault blocks. A blocked payment moves no tUSD8. It costs the agent key a little gas, which is the thief's cost, not yours.
- Use up today's budget, so your own agent cannot pay until tomorrow.

## What a thief with the agent key cannot do

These come from the interface (`docs/INTERFACES.md`), not from a proof written here. The contract tests are Account 1's.

- Withdraw your tUSD8. Withdrawing sends the caller's own balance, and the agent key has none.
- Change the rules, add a payee, or approve its own queued payments. Those are owner actions.
- Pay an address you have not approved, or a payee whose registered name does not match the invoice.
- Spend more than the per payment limit in one payment.

## What you do

1. **Revoke the key.** One tap, on Home, the Queue and the Rules screen. Revoking is permanent, so the key can never spend again.
2. Reject any payments waiting in the queue.
3. Withdraw what you do not need from the vault.
4. Set up a new agent key. A revoked key cannot be used again.

## What this does NOT cover

- **If the owner key is stolen, nothing here helps.** The owner can withdraw everything and change every rule. Whoever holds the owner key is the owner.
- **An approved payee that misbehaves.** If you approved a payee and it is dishonest, the vault will pay it, within the budget. Parapet checks that the name matches the address. It cannot check that the seller is honest.
- **A dishonest merchant inside the limits.** An agent can be talked into buying something useless. The limits bound the loss, they do not prevent it.
- **Wrong data on screen.** If the RPC or the explorer lies to this page, the page shows what it was told. The proof page links the transaction so you can check it elsewhere.
- **Phishing and a compromised wallet or browser.** Every owner action is a wallet prompt that you must read. A fake page can ask for the same prompt.
- **Bugs in the contracts.** There is no external audit (`docs/SECURITY.md`). The contracts are deployed on the QDay test network and source verified, but not externally audited.
- **Gasless payments.** When the gasless path exists, a thief with the key can sign payments and anyone can send them. The same limits apply. Gasless is not live and is labelled Simulated wherever it appears.
