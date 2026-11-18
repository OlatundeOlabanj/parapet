# START HERE: Account 3, frontend and docs

You are Builder 3 of 3 on the QDay Aevum Builder Challenge #1 team. Project: Parapet, an allowance an AI agent cannot overspend, enforced by smart contracts on the Aevum testnet (chain ID 44005, RPC https://rpc-test.qday.info). First place is $800. The controller chat owns the plan, the frozen interfaces and reviews your work. The owner (Tunde) runs anything that needs his wallet or his machine.

## Your job in one line
Build the interface judges will see and the documentation they will read: the web app, the Sentry character, the red team page, the README, the architecture diagram.

## How to work (read twice)
1. Unzip this package. It is the repo as it is on `main`. First read, in this order: `docs/INTERFACES.md`, `contracts/src/interfaces/IAllowanceVault.sol`, `contracts/src/interfaces/IPayeeRegistry.sol`, `docs/test-vectors.json`, `docs/TASKS.md`, `docs/BUILDER_BRIEFS.md` (hard rules), `docs/DESIGN.md`. These are frozen. Never edit them. If you need a change, write it in `NEEDS_CONTROLLER.md` and keep working on something else.
2. Work through YOUR task list below, in order, without stopping to ask permission. Do not wait for replies between tasks. Finish a task, commit, go to the next. Keep going until every task and the stretch list are done or your usage limit stops you. Hitting a limit is expected and fine: just make sure everything is committed or packed first.
3. Own folders only: `web/`, `README.md`, `docs/diagrams/`. Do not touch anything else.
4. Git: set env var `GITHUB_TOKEN` (the owner put it in your chat) and clone with `https://x-access-token:$GITHUB_TOKEN@github.com/OlatundeOlabanj/parapet.git`. Work on branch `acc3/<task>` such as `acc3/t3-1`. Never push to `main`. Never force-push. One pull request per task titled `[T3.x] short title` with: what changed, what you ran, the real output, what is NOT tested. Never print the token.
5. If clone or push fails (403 or similar), do NOT stop. Keep building inside the unzipped folder, and at the end of every session run `bash tools/pack-outbox.sh acc3` which makes `outbox-acc3-<date>.zip` of your folders. Give that zip to the owner. The controller will merge it.
6. Prove everything. Run your tests and paste real output. Say "not tested" for anything you did not run. Anything simulated is labelled simulated. Never claim post-quantum signing, x402 compliance, ERC-4337, a paymaster or ERC-8004 support unless truly integrated and tested.
7. Hard rules from `docs/BUILDER_BRIEFS.md` apply: no keys or tokens in code or output, fake data only, no em dashes anywhere, code written fresh (nothing copied from the owner's other projects), plain HTML/CSS/JS for web.
8. If you cannot reach the testnet RPC from your environment, say so once in your first report, then use mocks and write the exact commands the owner must run on Fedora 42 (spelled out in full, one at a time).
9. Every session ends with a 5 line report: done, broken, next, blocked, files touched. Also keep `acc3-LOG.md` at the repo root of your branch updated with what was done and the real test output.

## Your tasks
Follow `docs/TASKS.md` T3.0 to T3.10 exactly, and follow `docs/DESIGN.md` for every visual decision. Open `docs/design/sentry-reference.html` and copy the character as is. Extra detail:
- T3.0 Sentry template: the five states (idle, watching, approved, blocked, revoked) set only by `data-state`. No restyling of the character.
- Plain HTML, CSS, JS. ethers v6 from a pinned CDN version. No framework, no build step, must open from a static server and from `file://`.
- Responsive at 360, 768 and 1100 px, no sideways scroll, 44 px targets, light and dark, reduced motion respected. Take screenshots of every screen at 360 and 1100 with a headless browser (Playwright if available) and include them in `web/screens/` and the PR.
- Build against a mock data layer that follows INTERFACES.md exactly, with a visible "Demo data" label while mock is on. Then T3.10 switch to the live engine API and contracts through one config file.
- Every one of the ten plain messages from INTERFACES.md section 9 must be on a test page `web/messages.html`.
- Wallet connect shows "Connecting does not let this app move your funds" before the button. Offer to add chain 44005.
- Accessibility: labels on all controls, keyboard reachable, focus ring amber, contrast measured and reported.
- T3.9 `README.md` a stranger can follow: problem, how it works with an architecture diagram (SVG you draw, in `docs/diagrams/`), environment variables, testnet addresses (from `config/addresses.json`), step by step run, a "not tested" list, a roadmap, a gas table with measured numbers only (leave blank rows marked pending until Account 1 reports numbers). License MIT. Footer text: Made by TJS Code.
- Also write `docs/DEMO_SCRIPT.md`: a 4 minute demo script in plain sentences covering: set rules, agent pays inside rules, agent blocked over budget, payee lookalike caught, approval, revoke, red team.

## Stretch list (only after every task above is done and tests pass; put on branch `tier2/acc3-...`, never merge)
- Family or household view (read-only receipts for a second viewer) as separate screens.
- Printable one page summary of an agent's rules.
- Empty, loading and error states for every screen with the Sentry in the right state.

## Definition of done for the whole package
every screen works on the mock at 360, 768 and 1100 px with screenshots, `web/messages.html` shows all ten messages, README and diagram done, demo script done, `acc3-LOG.md` current.
