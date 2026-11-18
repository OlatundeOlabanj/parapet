# Account 3 log (frontend and docs)

Branches: one per task, `acc3/t3-N`, each stacked on the one before it. Pull requests are titled `[T3.N] ...`.
Real test output for each task is committed under `web/tests/results/`.

## Environment facts (first session)

- `eth_chainId` against https://rpc-test.qday.info from this sandbox: not reachable (curl returned no HTTP status). Live checks must be run on the owner's machine. Exact commands are in README.md (section "Live checks") once T3.9 lands.
- cdnjs and jsDelivr are not reachable from this sandbox either. The pinned ethers script is checked in the browser tests by serving the same file from the npm package (ethers 6.13.4).
- GitHub clone worked on the second attempt (the first token had no Contents permission).
- Headless Chromium (Playwright 1.63.0) is available, so screenshots and browser tests are real.

## T3.0 Sentry template (done)

- `web/css/sentry.css`: extracted from `docs/design/sentry-reference.html` with awk, not retyped. Only two size classes added (`sm` 48 px, `md` 96 px).
- `web/js/sentry.js`: shared template. `Sentry.markup(state, size)` returns the SVG, `Sentry.set(svg, state)` changes only `data-state` and the aria label.
- `web/css/tokens.css`: tokens from DESIGN.md section 2 for light and dark, plus a manual `data-theme` override. One extra neutral `--muted` for secondary text, to be contrast checked in T3.1.
- `web/sentry.html`: preview page. Its state buttons exist only for the preview.
- Test: `node web/tests/browser/sentry.mjs` checks 5 states, computed animation names, reduced motion final pose, console errors. Result: 47 PASS, 0 FAIL (`web/tests/results/t3-0-sentry.txt`).
- Lint: `npm test` in `web/tests` checks for em dashes, en dashes, spaced double hyphens and emoji in every file this account owns.
- Not tested: Safari and Firefox rendering. Animations only checked in headless Chromium, as DESIGN.md section 9 already says.

## T3.1 Static shell (done)

- `web/index.html`: skip link, header (brand, "Demo data" pill in mock mode, wallet chip, theme toggle), five-item nav (bottom bar under 768 px, top row from 768 px), main, footer "Made by TJS Code".
- `web/css/app.css`: tokens only, no gradients, no shadows, radius 12, 44 px targets, amber focus ring, reduced motion, 520 px column and 960 px at 1100 px.
- `web/js/config.js`: the one config file (mode, engine URL, chain, addresses). `?mode=live&vault=0x...&registry=0x...&engine=...` also works.
- `web/js/ui.js`: one inline SVG icon set, `esc()`, toasts, confirmation sheet. `web/js/app.js`: hash router, theme toggle kept in memory only, nav state.
- ethers 6.13.4 from jsDelivr with an SRI hash. The hash was computed from the npm tarball file. Not verified against the live CDN (not reachable from this sandbox), see "not tested".
- Test: `node web/tests/browser/shell.mjs`: 50 checks, all pass (file:// and static server, 360/768/1100 px). Output in `web/tests/results/t3-1-shell.txt`.
- Contrast: `node --test web/tests/unit/contrast.test.mjs`, output in `web/tests/results/t3-1-contrast.txt`. Two findings reported in NEEDS_CONTROLLER.md.
- Not tested: the real CDN download and SRI match, Safari and Firefox, screen reader behaviour.
