# Parapet design spec (owner: controller, builder: Account 3)

Goal: a calm, minimal, phone-first interface that feels like a bank's control room, not a crypto demo. One original character, a few honest animations, plain words. Visual target: `docs/design/home-mock.html` (open it, plus `home-mock-dark.png` and `home-mock-light.png`; match it, then improve it). Character reference: `docs/design/sentry-reference.html` (open it, copy the SVG and CSS patterns, do not restyle the character).

## 1. Direction: "Ledger room"

A quiet, dark, dense control room for money, designed from the product and not from a template. Research (Linear, Vercel Geist, Mercury, Stripe dashboards, and published lists of AI design tells) agrees on the same things: neutral palettes with one accent, hairline borders instead of shadows, tabular numbers, one or two typefaces chosen on purpose, and depth that means something.

What makes Parapet look like itself and not like a template:

- **The ledger row.** Every payment, everywhere, is one row in the same shape: a small rule mark on the left (which rule decided), one plain sentence in the middle ("Blocked: payee is not on the list"), amount in mono on the right, time under it. Rows, not cards. Tables for tables.
- **The wall meter.** The daily budget is a thin bar with merlon shaped notches at 25 percent steps (the parapet), filled in neutral, the remaining part outlined. This is the only decorative shape in the app and it is also data.
- **The checkpoint line.** A transaction is a 2 px line with five dots (created, signed, broadcast, mined, confirmed). The current dot is amber. Nothing else animates.
- **Mono where it is data.** Addresses, hashes, amounts and receipt ids are set in a monospaced face with tabular numbers, middle truncated (`0x27f1…35A7`) with a copy control. Lookalike addresses in the Payee Shield are shown stacked with the differing characters marked.
- **The Sentry only on events** (section 4). The app is otherwise typographic.

Anti-slop rules (checked by a test, section 8): no gradient anywhere in UI chrome, no gradient text, no backdrop blur, no glow, no box shadow except on one popover or sheet layer, no cards inside cards, no icon on every link, no pill badges for decoration, no centred hero with two buttons and a logo row, no count-up numbers, no fade and slide on every section, no bounce easing, no emoji, no purple or blue-violet hue anywhere, no invented numbers or placeholder copy. Buttons say what they do ("Approve 0.50 tUSD8").

## 2. Tokens (supersedes earlier versions; blacks and greys plus one accent)

Dark is the default theme. Light is supported and is a true counterpart, not an inversion.

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--bg` | #0B0B0C | #F4F4F1 | page |
| `--surface-1` | #111113 | #FBFBF9 | panels, rows hover |
| `--surface-2` | #18181B | #FFFFFF | raised panels, inputs |
| `--surface-3` | #202024 | #ECECE8 | selected row, pressed |
| `--line` | #26262A | #DEDEDA | 1 px hairlines |
| `--line-strong` | #36363C | #C6C6C0 | input borders, dividers that matter |
| `--text` | #EDEDEA | #0D0D0E | primary text |
| `--text-2` | #A3A3A0 | #55554F | secondary text |
| `--text-3` | #74746F | #7C7C76 | tertiary, timestamps (large or non text use only if contrast fails) |
| `--accent` | #FFB020 | #D98A00 | signal: the coin, "Checking", the current dot, focus ring, active tab underline |
| `--on-accent` | #0B0B0C | #0B0B0C | text on an accent fill |
| `--ok` | #4FB286 | #1F7A55 | Paid dot and word only |
| `--stop` | #E5654F | #B8401F | Blocked or Revoked dot and word only |

### 2a. Type roles (29 Nov 2026, the owner supplied Unbounded and Instrument Serif; both are SIL OFL, files in web/fonts with their licences)

| Role | Face | Where it is allowed |
| --- | --- | --- |
| Display | Unbounded (variable weight, Latin subset) | The Parapet wordmark, big page headlines, the large verdict word (MATCH, CLOSE BUT WRONG, NOT REGISTERED), the wall meter label. Nowhere else. |
| Accent | Instrument Serif italic | One short phrase per page, at most. Never for numbers. |
| Words | Geist | Body, buttons, labels, tables. |
| Data | Geist Mono | Every amount, address, hash, date and counter. Decorative faces never touch data a person must verify. |

Urbanist was asked for but not delivered, so it is not used. Azonix, Apoc, Gonero and Quffer are paid or personal use fonts and are not used. Remote font hosts stay forbidden: every face is self hosted.

Rules: the primary button is neutral and inverse (fill `--text`, label `--bg`), the secondary is a 1 px `--line-strong` outline, the destructive action (Revoke, Reject) is an outline with the `--stop` word. Amber is never a large fill and never a button background except the single "Approve" in the approval queue, where it is allowed. Status colours are a dot and a word, never a card fill. Surface steps replace shadows: a raised thing is one step lighter in dark and one step whiter in light. Verify every text pair at 4.5:1 and every non-text control edge and the focus ring at 3:1 in both themes; fix the token, never the test.

## 4. The character: the Sentry

Original, drawn by us, lives only in inline SVG. A small helmeted watchman on a stone wall (the parapet). Its single amber eye is the same coin as the logo. Do not add faces, limbs, speech bubbles or names. Never imitate any existing mascot.

State machine, changed only by real events:

| State | Trigger | Motion | Word shown |
| --- | --- | --- | --- |
| idle | no activity | slow breathing, blink every 4.6 s | Idle |
| watching | engine reports `created` to `broadcast` | eye scans left and right | Checking |
| approved | receipt status Executed or owner approves | one nod, eye pulses once, tick draws | Paid |
| blocked | `PaymentBlocked` or rejected | plank rises in front, eye narrows, cross shows | Blocked |
| revoked | `AgentRevoked` | head sinks, eye closes, flag fades, stays | Revoked |

Rules: max one animation at a time, each under 600 ms except the idle loops (CSS only, no JS timers). `prefers-reduced-motion` shows the final pose with no movement (already in the reference). Never play a state unless the matching event happened. Placement: home screen header (large, 160 px), approval queue empty state, receipt detail (small, 48 px), red team page (one per attack, shows blocked). Not allowed: in modals that ask for money decisions, in the footer, on error pages that hide the real error text.

Simulated events (chaos switch) show the sentry plus the label "Simulated".

## 5. Motion

- Easing `cubic-bezier(.2,.7,.2,1)`, durations 150 to 300 ms for UI, up to 600 ms for the sentry.
- Allowed: state change of the sentry, a row that arrives because a real event happened (fade only, 160 ms, never on first page load and never on scroll), progress of a transaction (a thin 2 px line that fills through created, signed, broadcast, mined, confirmed), the wall meter filling to its new value (200 ms), button press scale .98. A changed number is simply replaced; no count up.
- Not allowed: parallax, scroll-jacking, auto-playing loops other than the idle sentry, confetti, shaking, glow pulses.
- Transaction timeline is the key motion: five dots on a line, the active dot amber, completed dots ink, failed dot `--stop` with its word. A replaced transaction shows "Replaced, faster fee" in plain words.

## 6. Screens (what each must show first)

1. Home: sentry, balance, "Spent today 12.00 of 50.00 tUSD8" with a 4 px bar, agent state word, and a single "Waiting for you: 2" row if anything is pending.
2. Approval queue: one item per card, payee name, amount in tUSD8, the reason in a sentence, Approve and Reject side by side (Approve is amber), the big Revoke button always reachable. Confirmation sheet repeats the effect: "You are about to send 40.00 tUSD8 to Acme Data Limited."
3. Receipts: rows, not cards. Status word, amount, payee, time, explorer link. Blocked rows show the plain message from INTERFACES.md section 9.
4. Agent setup: rules as sentences with inline editable numbers ("Spend up to [50] tUSD8 a day, [20] per payment. Ask me first above [10]."). Live validation matches the contract.
5. Payee check: type a name, see Match, Close or None. A lookalike shows the two names stacked with differing characters marked.
6. Red team: five rows, each a Run button, status word, transaction link, sentry blocked state. Anything simulated is labelled.
7. Connect wallet: the sentence "Connecting does not let this app move your funds" is visible before the button.

## 7. Content rules

Plain sentences, present tense, no jargon (say "payment", not "transaction", in owner-facing text; the timeline may say transaction). No exclamation marks. No em dashes. Numbers always with unit. Empty states say what will appear and who causes it. Footer: Made by TJS Code.

## 8. Build rules for Account 3

Plain HTML, CSS, JS. Copy the sentry SVG into one shared sprite or inline template in `web/`, drive it only by setting `data-state` on the SVG. Light and dark follow `prefers-color-scheme` with a manual toggle stored in memory (no storage). Check at 360, 768 and 1100 px and report with screenshots. Lighthouse-style checks: no console errors, every image or SVG has a label or is hidden from screen readers, keyboard can reach every action.

## 9. Not tested / open

Character not trademark checked beyond common sense. Colour contrast values above are targets, Account 3 must measure and report. Animations are checked only in headless Chromium so far.

## Brand mark (22 Nov, v4 graphite, final)

Files in `docs/brand/`: `parapet-icon.svg` (primary app icon), `favicon.svg` (simplified for 16 and 32 px), `parapet-mark.svg` (one colour mark for headers, uses currentColor), PNG exports (`icon-512.png`, `icon-192.png`, `apple-touch-icon.png`, `favicon-32.png`, `favicon-16.png`).

The mark is the Sentry in graphite: a pale grey helmet with a near black glass visor and one amber coin eye, standing behind two merlons of a dark grey wall, with a small amber flag. Depth and gloss are allowed on the icon and the in-app Sentry only. It is original work, not derived from any other icon or character. Rules: never recolour, never add text inside the icon, keep clear space of one eye width, below 48 px use `favicon.svg`. The violet and teal versions were rejected and removed.

## 8. Sentry skin and the anti-slop test (T3.20)

The in-app Sentry takes the icon's look: helmet #EEEEEA to #A9A9A4, visor #070708 to #1D1D21 with a thin light rim, coin amber with one highlight, wall #45454B to #1C1C1F with a lit top edge #9A9AA2, one soft drop shadow under the wall. State machine and CSS-only motion rules in section 4 do not change. Keep the SVG under 6 KB and keep `prefers-reduced-motion` working.

`web/tests/unit/design-lint.test.mjs` must fail the build when, in `web/css`, `web/js` or any page except the Sentry and icon SVG files: a gradient function appears, `backdrop-filter` appears, `box-shadow` appears outside the popover and sheet selectors, a colour with hue between 245 and 330 degrees is used, the words `bounce` or `elastic` appear in an easing, a count up helper appears, an `<img>` or text uses an emoji, or a pill radius above 12 px is used outside the status dot. It also checks that every colour in the CSS is a token reference or one of the tokens in section 2.

## 9. Every page follows the same rules (page patterns)

One shared layout file owns the header, the footer and the bottom navigation, so no page can drift. Each screen is built from the same five parts only: **ledger rows**, **panels** (one level, never nested), **the wall meter**, **the checkpoint line** and **mono data**. No page invents a new component without a line added here first.

| Screen | Leads with | Must not have |
| --- | --- | --- |
| Home | the agent's state, today's spend and the wall meter, then what needs approval | hero banner, feature cards |
| Queue | one panel per pending item: amount, plain reason, payee check line, Reject and the one amber Approve | auto-approve, hidden fees |
| Ledger (receipts) | filter row, then ledger rows newest first; a row opens the checkpoint line and the rule that decided | cards, pagination dots |
| Rules and Funds | the current values as a table, each with an Edit action and what it would change in tUSD8 | sliders without numbers |
| Payee and Shield | the address field, the stacked comparison with marked characters, one plain verdict | colour only status, all caps |
| Red team | five attack rows, each with Run, the blocked reason and the transaction hash | celebration effects |
| Proof | read only ledger rows, newest first, verify a receipt by id | wallet prompts |
| Notifications | channel rows (Phone, Email, Webhook) with status, a Test button, the iOS note | permission prompt on load |

Footer on every page: `Made by TJS Code`, 12 px, `--text-3`, centred above the bottom navigation on phone and bottom left on desktop.

Improvement pass after the first build: Account 3 puts its own screenshots next to the mock in `docs/design/` and lists in `acc3-LOG.md` three things it would still improve; the controller picks which ones to do. Empty, loading and error states for every screen are part of the build (plain sentence, one action, no illustration except the Sentry where section 4 allows it).

## 3b. Home hero, attack strip, post-quantum page, copy buttons (29 Nov 2026)
- **Check before you pay** is the first card on Home: name, address, one large Unbounded verdict (Match green, Close but wrong red with the differing characters marked, Not registered amber), then the owner's cap line. A 2 px checkpoint line sweeps once while it reads (skipped under reduced motion). It asks the same payee check as the Payee check screen (`Api.backend.checkPayee`). If the engine does not answer in live mode it falls back to the registry names read from the chain and says so (`js/cop.js`).
- **Try an attack** (Home compact, Red team full): five buttons. Demo mode plays the payment line, a particle burst and a seal, labelled Demo. Live and hosted mode never fake: it shows the newest real blocked payment for that reason with its explorer link.
- **pq word**: after a Match the check shows none, attested, warning or unknown from the engine's `pq` field (INTERFACES.md 1.23). It never changes the verdict. In demo mode the mock returns `attested` and labels it Demo.
- **quantum.html**: "What is and is not post-quantum here", one serif accent, a toggle with four rows. Exact scope only; no claim of quantum safety, audit, or other payment standards.
- **Copy buttons** follow every full address or hash (drawn in CSS, no text inside the button); a toast says Copied. Loading states are grey skeleton bars. The wall meter notches count in.
