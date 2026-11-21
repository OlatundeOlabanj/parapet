> ON HOLD (21 Nov): the violet brand colours and the Sentry re-skin below are rejected by the owner. Builders keep the existing ink, stone and amber theme until the controller publishes a new palette (blacks, greys and one accent, no purple). Do not apply sections 2 and "Sentry re-skin" changes yet.

# Parapet design spec (owner: controller, builder: Account 3)

Goal: a calm, minimal, phone-first interface that feels like a bank's control room, not a crypto demo. One original character, a few honest animations, plain words. Reference files: `docs/design/sentry-reference.html` (open it, copy the SVG and CSS patterns, do not restyle the character).

## 1. Principles (research summary)

- Calm beats flashy. Finance interfaces earn trust with restrained colour, readable type and clear hierarchy. Too many animations and too-bright colours cost trust.
- Motion must mean something. A mascot or animation is only allowed when it reflects a real event (API response, contract result, user action). No looping decoration.
- Agent interfaces build trust by showing: what the agent is about to do, why, what it may not do, and an instant stop. Every payment shows the rule that allowed or blocked it.
- Human approval must be quick on a phone: one thumb, large targets, the effect stated in tUSD8 before the button is pressed.
- Do not look templated: no glow behind UI, no glass blur on cards, no emoji, no stock 3D, no gradient hero or gradient buttons, no icon library mix. Depth and gloss are allowed only on the two brand objects (the app icon and the Sentry). Everything else is flat, with real spacing, one typeface and two accents (violet for brand surfaces, amber for the action and the coin).

## 2. Tokens (supersedes TASKS.md colour line)

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--stone` | #F5F2EB | #0F0C22 | page background |
| `--surface` | #FFFFFF | #181435 | cards, sheets |
| `--ink` | #16122E | #F1EEF8 | text |
| `--ink-2` | #5A5575 | #A9A3C9 | secondary text |
| `--line` | #DAD5C8 | #2D2756 | 1px borders |
| `--brand` | #5B3FE0 | #9B7BFF | brand surfaces: header band, links, selected tab, progress line |
| `--brand-deep` | #2A1B8F | #2A1B8F | the wall in the Sentry, large brand fills |
| `--amber` | #FFB020 | #FFB020 | the one action colour: primary button, coin, focus ring, "checking" |
| `--ok` | #2A7253 | #5CB890 | status dot and text for paid only |
| `--stop` | #B8401F | #E8734F | status dot and text for blocked or revoked only |

Brand violet comes from the app icon (`docs/brand/parapet-icon.svg`: #9B7BFF, #5B3FE0, #2A1B8F). Use `--brand` as text only if contrast against its background is at least 4.5:1 (measure it, #5B3FE0 on #F5F2EB and #9B7BFF on #0F0C22 must pass). Body text stays ink on stone. Buttons: primary is amber fill with ink text, secondary is a 1px `--brand` outline. Cards are `--surface` with a 1px line, no shadow.

`--ok` and `--stop` appear only as a small dot or the status word, never as a card fill. Every status is a word first. Contrast: body text 4.5:1 minimum, check both themes. Amber text on stone fails contrast, so amber is a fill or ring, text on amber is ink.

## 3. Type, space, shape

- One family: system UI stack (`system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`). Numbers use `font-variant-numeric: tabular-nums`. No web font download.
- Scale: 14, 16, 20, 28, 40. Weights 400 and 600 only. Big number (balance, today's spend) at 40.
- Spacing grid 4 px, section gap 24, page gutter 16. Max content width 520 px on phone and tablet, 960 px on desktop.
- Radius 12 for controls and cards, 999 for pills. 1px borders, no shadows.
- Tap targets at least 44 px. Visible focus ring on every control: 2 px amber ring, 2 px offset, plus a 1 px ink outer edge in the light theme so it reaches 3:1 (amended v1.2 after Account 3 measured 1.52:1).
- Responsive: design at 360 px first, then 768, then 1100. Nothing scrolls sideways at any width. Desktop adds a two-column layout (status left, queue and receipts right), nothing else changes.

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
- Allowed: state change of the sentry, list item entering (fade and 8 px rise, 200 ms), progress of a transaction (a thin 2 px line that fills through created, signed, broadcast, mined, confirmed), number change on the balance (counts up over 400 ms), button press scale .98.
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

## Brand mark (21 Nov, v3, final)

Files in `docs/brand/`: `parapet-icon.svg` (primary app icon, violet), `favicon.svg` (simplified for 16 and 32 px), `parapet-mark.svg` (one colour mark for headers, uses currentColor), PNG exports (`icon-512.png`, `icon-192.png`, `apple-touch-icon.png`, `favicon-32.png`, `favicon-16.png`), and `alt/` with teal and ember colourways that are NOT used.

The mark is the Sentry: a glossy cream helmet with a dark glass visor and one amber coin eye, standing behind two merlons of a violet wall, with a small flag. It is original work, not derived from any other icon or character. Rules: never recolour, never add text inside the icon, keep clear space of one eye width, below 48 px use `favicon.svg`.

## Sentry re-skin (T3.20)

The in-app Sentry takes the icon's look so the brand is one thing: helmet cream (#F4F0FF to #D9D2F5), visor #140E3A with a thin light rim, coin amber with one highlight, wall `--brand-deep` with a lit top edge in #B9A8FF. Soft shading is allowed on the Sentry only (one highlight on the helmet, one shade on the right side, one drop shadow under the wall). The state machine and the CSS-only animation rules in section 4 do not change. Keep the SVG under 6 KB and keep `prefers-reduced-motion` working.
