# Owner app run with a real wallet on chain 44005 (7 Dec 2026)

One owner session in the hosted app (`index.html?mode=live`) with a real browser wallet (Rabby), by the owner, on the current vault `0xa7e10A06D1a333BA7437712833595Fb4aeBfC288`. Test network and test tokens only.

**Video of the run (1 min 57 s, captioned, wallet password screen cut, sped-up parts marked on screen):** [on YouTube](https://youtu.be/AGpxEWK0Z4M), or the same file in this repo at `docs/video/parapet-live-wallet-test.mp4`.

| Step in the app | Transaction on chain 44005 | Result |
|---|---|---|
| Deposit 5 tUSD8, first the token approval | `0xcc64a40575c51abdaabc4567441bed557ceecc07d201faefe782673161d9c033` (`approve`, 21:11:18 UTC) | ok |
| Then the deposit | `0x6a29cf0c72f6b10826088f42b1568dd9712c3c7d30cbb91a26db36be08e5aef0` (`deposit`, 21:11:43 UTC) | ok; the vault went from 0.3125 to 5.3125 tUSD8 |
| Set up an agent (3 tUSD8 a day, 1 per payment, ask above 1, key expires in 7 days) | `0x86c767fd7a34d664036238f655511b6a1ce53f48d3797fef506b4c8eb87a4903` (`setAgent`, 21:12:50 UTC) | ok; the app then showed the agent rules and the key expiry of 14 Dec 2026 |

Checked against the explorer API on 7 Dec 2026 (`/api/v2/addresses/<owner>/transactions`).

**What this shows.** The owner app in live mode connects a real wallet, notices the wrong network and offers to switch it, and sends real owner transactions that the vault accepts.

**What it does not show.** The engine was not reachable from the hosted page (the app said Read only), so the agent run, the red team page and the Payee Shield's transfer history were off. Approving a fresh held payment from the app is not shown in this run (the queue in the app listed older waiting payments, and the earlier approval was signed by the test script, see `JUDGE.md`). The queue and home views are left out of the video on purpose: one old payee appears in both Waiting and Paid states in the app, which we have not explained yet. The wallet owner and the agent address in this run are the same account.
