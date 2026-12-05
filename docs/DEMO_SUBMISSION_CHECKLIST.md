# Submission checklist (demo and submission)

Every item has a test: a command, or exact steps with what you should see. Fill the last column with the date and what you actually saw, not just "ok". An item with no entry is not done. Written by Account 3. Status: **the contracts are deployed on QDay testnet (`docs/DEPLOYMENTS.md`); fill each row with what you actually saw.** (The task list calls this file SUBMISSION_CHECKLIST.md. It is named `DEMO_SUBMISSION_CHECKLIST.md` so it stays inside the `docs/DEMO*` scope. Rename it with one `git mv` if you want the other name.)

Replace `OWNER_REPO` with `OlatundeOlabanj/parapet` (or the public location).

| # | Item | Test | Expected | Result (date, what you saw) |
|---|---|---|---|---|
| 1 | Repo is public and opens logged out | Open a private browser window with no GitHub login and visit https://github.com/OWNER_REPO . Then run `curl -s -o /dev/null -w "%{http_code}\n" https://github.com/OWNER_REPO` and `git ls-remote https://github.com/OWNER_REPO.git HEAD` | Page shows code and README. `200`. A commit hash is printed with no password prompt | |
| 2 | No secrets in the history | In a fresh clone run `git log --all -p \| grep -E -c "github_pat_\|ghp_[A-Za-z0-9]{20}\|gsk_[A-Za-z0-9]{20}\|sk-[A-Za-z0-9]{30}\|-----BEGIN (RSA \|EC )?PRIVATE KEY"` and `git ls-files \| grep -E "(^\|/)\.env$\|\.pem$\|\.key$"` | `0`, and no file names printed. (Last run by Account 3 on the working clone before this file was written: `0` and none.) Also rotate every token that was ever pasted into a chat | |
| 3 | Contracts deployed, addresses recorded | `python3 -c "import json;d=json.load(open('config/addresses.json'))['contracts'];print(d['PayeeRegistry'],d['AllowanceVault'])"` | Two non-null addresses with deploy blocks, not `None` | |
| 4 | Addresses open on the explorer | `curl -s -o /dev/null -w "%{http_code}\n" https://explorer-test.qday.info/address/0xVAULT` and the same for the registry | `200` for both, and the page shows contract code | |
| 5 | Exact code deployed is recorded | Open `docs/DEPLOYMENTS.md`. Run `git cat-file -t <commit it names>` | The page names a commit, `commit` is printed, and the status line no longer says NOT DEPLOYED YET | |
| 6 | "Verified source" is stated truthfully | `git checkout <commit from item 5> && bash contracts/install-deps.sh && bash contracts/script/verify-bytecode.sh` | Last line `RESULT: MATCH for both contracts`. The README and the video say "bytecode match", never "verified on the explorer", unless the explorer verification really works by then | |
| 7 | Opcode scan clean | `cd contracts && forge build && cd .. && node tools/check-opcodes.mjs contracts/out` | Reports no Cancun opcode (no `invalid opcode` risk on Shanghai) | |
| 8 | Live run produced real receipts | In the app live URL, run the red team page. Open each of the five transaction links | Five links open on the explorer, each is a transaction to the vault from the agent key. `docs/DEPLOYMENTS.md` or the proof page lists them | |
| 9 | Live link opens logged out | Open the hosted app URL in a private window on a phone and a laptop. The app needs no build, any static host works | Page loads, no console errors (open the browser console), says "Demo data" in mock mode or shows the vault in live mode, light and dark both readable | |
| 10 | Video link works logged out | Open the video URL in a private window | Plays without login, title and description present, length under the limit of the submission form | |
| 11 | Video matches the product | Watch once at normal speed with `docs/DEMO_SCRIPT.md` beside it | Every sentence matches the screen at that moment. It shows the claim of the script on screen at each step. (The script ends on the red team page; the submitted video of 5 Dec ends on the `judge-rerun` check instead.) Nothing from "Do not say" is said | |
| 12 | All tests pass from a clean clone | `git clone <repo> t && cd t/web/tests && npm install && npx playwright install chromium && npm test && npm run browser && cd ../../engine && npm ci && npm test` and, with Foundry installed, `bash contracts/install-deps.sh && forge test` | `# pass 88 / # fail 0`, `ALL 18 SUITES PASSED (597 checks)`, engine, agent and merchant `pass 325 / fail 0`, forge all pass. Numbers in the README match what you see, or the README is edited | |
| 13 | README claims all have proof | `cd web/tests && npm test` | The README test passes: every file the README points to exists, and its test counts match the committed results | |
| 14 | Honest limits are visible | Read the README section "Not built or not tested" and the status table | Both are present and match reality on the submission day. Anything newly built or newly broken is reflected | |
| 15 | Licence and credits | `head -3 LICENSE` and read the README "Team" section | MIT licence with the owner's name. The Team section names the owner and says AI assistants were used, with the logs `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md` | |
| 16 | Team listed in the submission form | Compare the form's team field with the README "Team" section | Same names, same roles | |
| 17 | No real funds, no real keys | `grep -rn -i "mainnet" README.md docs/*.md \| head` and read the banner on every screen | Every page says test network and test tokens only. No mainnet address is presented as ours | |
| 18 | Tester feedback link works (if the tour is submitted) | Open `web/tour.html` and press the feedback link at the end | The link opens a real form. `feedbackUrl` in `web/config.js` is not empty | |
| 19 | Anything promised in the video exists | List every feature named in the video, find its test result in `web/tests/results/` or `acc*-LOG.md` | No feature is named without a result. Roadmap items (ERC-4337, x402, post-quantum, gasless) are only called roadmap | |
| 20 | Submission text is the same as the README | Read the form's description next to the README top section | The form says "test network", does not claim an audit, and states the same deployment status as the README | |

## Order to do it in

1. Items 1 and 2 first. They can be done today and block everything else if they fail.
2. After the deploy: 3, 4, 5, 6, 7, 8.
3. After the live run is recorded: 9, 10, 11.
4. The day before the deadline: 12 to 20, then submit.
5. After submitting: open the submission page logged out once more and check it still shows what you sent.

## What this checklist cannot prove

It tests that things exist and match. It does not test that a judge will understand the product in 90 seconds. Ask one person who has not seen the project to watch the video and tell you what it does.
