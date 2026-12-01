# Hosting the demo

`web/` is plain HTML, CSS and JavaScript. There is no build step, no server code, no environment variable and no secret. Any free static host will serve it. `web/tests/unit/lint.test.mjs` fails if a token, a private key or an environment variable lookup ever appears in these files.

## Netlify Drop (about two minutes)

1. Go to https://app.netlify.com/drop, logged in or not.
2. Drag the `web` folder onto the page.
3. Open the address it gives you. On a phone, use a private tab so you are logged out.

## GitHub Pages

GitHub Pages serves the repository root or a `docs` folder, not `web`. Two options:

- Add a workflow that uploads `web` as the Pages artifact (the `actions/upload-pages-artifact` action with `path: web`, then `actions/deploy-pages`). The file `web/.nojekyll` is already there. **I have not run this**, I cannot reach GitHub Pages settings.
- Or copy the contents of `web` to a branch called `gh-pages` and select it as the source.

## What the owner sets

Nothing, to show the demo on labelled demo data: the page opens in mock mode and says **Demo data** at the top.

After the contracts are deployed, edit `web/config.js` once (vault, registry and their deploy blocks, the engine address if there is one, `feedbackUrl` for the tour), or hand people a link with the same values in the page address:

`index.html?mode=live&vault=0xVAULT&registry=0xREGISTRY&vaultBlock=DEPLOYBLOCK&registryBlock=DEPLOYBLOCK`

## Live links that work with no setup

Since 27 Nov 2026 `mode=live` defaults to the deployed vault and registry (docs/DEPLOYMENTS.md), so these two links need no other values:

- `proof.html?mode=live` reads the real vault on chain 44005: receipts, blocked attempts, verify a receipt. No wallet.
- `index.html?mode=live&owner=0xOWNER` is a read only view of one owner's vault.

Add `&defaults=off` to turn the built in addresses off (used by the test that checks the "needs addresses" message). Mock mode never reads a chain.

## Read only without a wallet

To show a vault to someone who has no wallet, add `&owner=0xOWNER`. The page shows that owner's balance, rules and receipts straight from the chain and says it is a read only view. Approve, reject, revoke and deposit say that the owner's wallet is needed.

`proof.html` needs no wallet and no owner. It reads the vault itself.

## If the engine is not reachable

The app checks the engine when it opens. If it does not answer it shows **Read only** in the header and a banner that says what is off (the agent, the red team and the payee name check) and what still works (balances, rules, receipts, the Payee Shield, the proof page, and your wallet's approve, reject and revoke). "Check again" tries the engine again.

## What a page needs from the internet

- `cdn.jsdelivr.net` for the ethers script (pinned version, integrity hash).
- The public RPC, `https://rpc-test.qday.info`, for chain reads, over HTTPS.
- The explorer API, tried first for log history and given up on if it does not answer, and the explorer site for transaction links.

## Not verified

- This was deployed to Netlify by hand (drag and drop of the `web` folder without `tests`) at https://parapet-payee-check.netlify.app/ . GitHub Pages was not tried. Updates are manual uploads until a deploy hook is set up.
- The explorer API's answer shape and whether it allows requests from a web page (CORS) are assumed. If it does not, log reads fall back to the RPC and the browser console shows one failed request.
- Not tested on a real phone.
