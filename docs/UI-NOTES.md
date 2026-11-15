# Full Plate — UI notes (packages/game)

## Running

| What | Command |
| --- | --- |
| Dev (real sim-core + content) | `pnpm --filter @full-plate/game dev` |
| Typecheck | `pnpm --filter @full-plate/game typecheck` |
| Tests (real sim + content) | `pnpm --filter @full-plate/game test` |
| Static build → `packages/game/dist/` | `pnpm --filter @full-plate/game build` |
| Dev server reachable from a tablet on the LAN | `pnpm --filter @full-plate/game dev:lan` (round 11: `dev`/`preview` are localhost-only) |
| Layout/touch/contrast probe; type audit (own preview, baseline) | `pnpm --filter @full-plate/game probe` / `audit` / `audit:large` |

Keys during service: <kbd>Space</kbd> pause/resume, <kbd>1</kbd>/<kbd>2</kbd>/<kbd>4</kbd> speed, <kbd>Esc</kbd> clear the selection.

## The sim door

- `src/sim.ts` is the **only** module that touches the simulation or content. It re-exports the sim-core API, `content`, and the constants the UI shows (`SERVICE_TICKS`, calendar constants and `weekdayOf`/`monthOf`, `TABLE_COST`, `RECRUITMENT_FEE`, `HIRE_CASH_BUFFER_SHIFTS`, `SHIFT_HOURS`, `MAX_MENU_ITEMS`, `shiftCost`).
- **Hiring affordability** has one home: `hireCheck(state, person)` in sim.ts → `{ fee, perShift, needed, canAfford }`, built only from sim-core's `recruitmentFeeOf`, `HIRE_CASH_BUFFER_SHIFTS` and `shiftCost` (sim-core's HIRE/HIRE_STAFF rule). The Staff tab's candidate and old-colleague cards call it; no screen does the sum itself. Swap in a sim-core `canHire` here if one is ever exported (it would also cover `MAX_STAFF`, which isn't exported).
- The milestone-1 stubs (`src/dev/`, `VITE_USE_STUBS`, tsconfig `paths` fallbacks) were removed at integration; see docs/REVIEW.md.

## Structure

```
src/
  App.tsx              title → new game → phase router (planning / service / evening, event modal, game over)
  sim.ts               the one door to sim-core + content (stub switch)
  state/gameReducer.ts useReducer: GameState + UI memory derived from SimEvents
  state/save.ts        localStorage save/load, useAutosave (on day/phase change, never per tick)
  screens/             TitleScreen, NewGame, Planning (+ planning/*Tab), Service, Evening, EventModal, GameOver
  canvas/RestaurantView.ts  pure canvas renderer; its only memory is cosmetic sprite positions
  components/          MoneyText, Bar, Stars, Tabs, Stepper, StatusBar, Plate
  lib/                 format (pence → £), calendar, content lookups, staff helpers, starterMenu
  theme.css            all styling; CSS variables at the top
```

- Tick pacing: requestAnimationFrame runs 2 × speed ticks per real second (one service takes 60 s at 1×). Remainders carry between frames, and one frame runs at most 8 ticks, so a backgrounded tab does not fast-forward.
- Autosave: a save is written every time the day or phase changes. Starting service saves the tick-0 state, so Continue after closing the tab mid-service replays that service from 12:00. A game-over removes the save.

## Contract gaps

Closed at integration (see docs/REVIEW.md): calendar (1), rejected-command reasons (2, toasted from the LOG "bad" event), prices before you click (3, exported constants), `eightySixed` (4), `comped` (5), `gameOverReason` (6), `hired` candidates (7).

Still open:
8. **Who serves whom.** Nothing links servers to tables; server movement on the canvas is cosmetic. `Customer.eatUntil`/`stageTick` exist but are not drawn yet.
9. **Log entries have no subject.** `LogEntry.ref?` would let a ticker line highlight a table.
10. **Stock quotes.** The order sheet shows base `unitCost`; the real charge includes seasonality and the difficulty multiplier. *Nice to have:* `orderQuote(content, state, ingredientId, qty)`. ORDER_STOCK cannot be cancelled.
11. **Reputation by source.** `DayResult` has only totals.

## Known rough edges

- The canvas lays out up to ~14 tables in a grid. Above that it still works, but tables get small. Queue sprites cap at two rows on the pavement, and the "N waiting" badge counts the rest.
- Smooth movement is cosmetic interpolation between tick positions. At 4× people walk fast but stay readable.
- The menu matrix places dishes with no sales on margin alone, along a vertical line. It becomes meaningful after day one.
- Fonts (Fredoka, Nunito) are bundled through @fontsource; there are no network font requests.
- Light theme only. The minimum width is 1024 px (`body { min-width: 1024px }`).

## Round 2 (incidents, goals, staff matters, review fixes)

### What's on screen

| Where | What | Sim contract used |
| --- | --- | --- |
| Service, top of right panel | **Incident cards**: icon, title, body, countdown bar (`ticksLeft` against ticks elapsed since `startedTick`), 2–3 option buttons with cost (red) or "free" (green). Click → `RESPOND_INCIDENT`. Resolved cards show the outcome and fade (1.6 s). | `state.incidents`, `INCIDENT_STARTED`, `INCIDENT_RESOLVED` |
| Service canvas | Pulsing tomato ring + "!" badge on the incident's table (`tableId`, or the table of `customerId`), on a queueing party, or on a staff sprite (`staffId`). Hovering/focusing the card makes its ring stronger. | `Incident.tableId/customerId/staffId` |
| Service | **Auto-pause** on `INCIDENT_STARTED` at 1×/2× (setting); at 4× never pauses, shows an info toast. The tick batch stops on the tick an incident starts so the pause lands exactly there. | |
| Service ticker | Outcome line per `INCIDENT_RESOLVED` (good unless ignored or the text says they left/walked out/…). Skipped if the sim already logged the same text. | |
| Service, under the clock | Weekday name; **staff strip**: each person on the floor today, fatigue bar, Break (`GIVE_BREAK`), "☕ On break" while `tick < breakUntilTick`. | `Staff.fatigue`, `Staff.breakUntilTick` |
| Service | Amber banner "You're covering the kitchen and the floor yourself — expect slow food." | `state.ownerCovering` |
| Service + Planning | **Goals** card: up to 4 unfinished goals of the lowest unfinished tier, progress bar, hint, reward chip, "Show me" (jumps to the tab for add_dishes / hire_role / order_stock / buy_table). Collapsed one-liner on Service. Goals completed today flash with their reward; `GOAL_COMPLETED` → celebratory toast. On a fresh game (empty menu) the card is spotlit (amber ring, pulses twice) and sits left of the tabs, first in reading order. | `state.goals`, `GOAL_COMPLETED` |
| Planning > Staff | **Train** per person (`TRAIN`), fee from `TRAINING_FEE` if sim-core exports it (else "£—"). Disabled with the reason shown when they're the only one in their role on today, already training, or out of planning. "📚 Training today" when `trainingDay === day`. | `Staff.trainingDay` |
| Planning | "What do I do?" popover: five first-week steps. | |
| Evening | **What happened today**: one row per incident with the button label chosen ("Left it" for ignored) and the outcome. From `DayResult.incidents`, with labels from the resolved `state.incidents`. | `DayResult.incidents` |
| Evening | **Owner covered**: honest comparison with the most recent day nobody was missing (covers, walk-outs, ★), or a plain line if there isn't one; **Hire →** goes to tomorrow's Staff tab. | `DayResult.ownerCovered` |
| Evening | Walk-outs > 5 and room for a table → "Buy a table →" (tomorrow's Restaurant tab). | |
| Evening | **Worst dish** ignores dishes under 3 plates; labelled "Lowest quality" (one dish ≥ 8 points below the rest's average) or "Least popular" (fewest plates against its own course), with the reason; "Nothing stood out" otherwise. Uses the service tally still on the state in the evening. | `state.service.dishes` |
| Status bar | ⚙ Settings: auto-pause on incidents, starting speed. `localStorage` key `full-plate:settings:v1` (not in the save). | |
| Title | Saved game shows the name, then **Day N · £cash** large, the date small. | |

### Review fixes (docs/REVIEW.md)

- "86": header reads **"Take off today's menu (86)"** with a tooltip; each button has a tooltip and an aria-label "Take X off today's menu"; done rows say "Off today".
- Keyboard: seated tables are a list of buttons in Manager's actions (Tab to move, Enter/Space to select). Space/1/2/4 shortcuts are ignored when focus is on a button, input, radio, tab or link (`shortcutsBlocked`), so Space presses the focused button. Escape still clears the selection.
- Contrast: `--tomato` `#e0533d → #c4412b`, `--basil` `#4d8f47 → #3c7a37` (canvas copies too). As text on cream 4.6:1 / 4.8:1; white labels on them 5.1:1 / 5.2:1 (were 3.5–3.9:1).
- Walk-outs → table tip and worst-dish filter: see the table above.

### Before and after the sim lands

The UI reads every round-2 field as optional:

- `incidents`, `goals`, `ownerCovering` undefined or empty → no incident cards, no Goals card (Planning keeps its old full-width layout), no banner. `DayResult.incidents/ownerCovered` absent → those evening blocks are hidden.
- `TRAIN` / `GIVE_BREAK` / `RESPOND_INCIDENT` rejected (LOG "bad") → a toast. During service a refusal is a result with exactly one LOG "bad"; it becomes a toast and is kept out of the ticker.
- `sim.ts` reads `TRAINING_FEE` (or `TRAIN_FEE` / `TRAINING_COST` / `TRAIN_COST`) and `suggestedOrder` by name, so the game typechecks and runs with or without them. `restockLines()` (planning/stockNeeds.ts) calls `suggestedOrder` when present, else the UI forecast. The evening "Restock for tomorrow" and the Stock tab "Fill what's short" both go through it.
- `Staff.trainingDay/breakUntilTick` are read through `lib/staff.ts` helpers.

### Verified against the live sim

When this section was written, sim-core's round-2 work was in the working tree but not committed. The game typechecks and all 41 tests pass against it and against the committed sim-core (a worktree at `d75082e`). A Playwright run on the live sim (2×, Student Quarter, chef only) showed the following. Goals came from the sim. Goal toasts fired. The owner-covering banner appeared. A `big_party` incident auto-paused the game and was resolved by clicking an option. The evening list and the owner-covered note were correct. "Restock for tomorrow" used `suggestedOrder`. `TRAINING_FEE` (£120), `BREAK_TICKS` and `TRAINING_SKILL_GAIN` are picked up by name.

**Still to do once sim-core commits:** delete the UI forecast (`stockNeeds`/`shortfall`/`expectedCovers` fallback in `screens/planning/stockNeeds.ts`) and import `suggestedOrder` directly in `sim.ts`. It is kept for now so the committed game still builds against the committed sim-core, which lacks `suggestedOrder`. The Stock tab's per-ingredient "needed" column also comes from the UI forecast. The sim's forecast API returns only order lines, not per-ingredient need.

### Tests

`src/__tests__/round2.test.tsx` (+ `fixtures/round2.ts`: a real `newGame` state with incidents, goals and owner coverage added by hand; every transition still goes through the real sim): RESPOND_INCIDENT from the card and through the reducer (asserting either outcome: resolved by the sim, or refused as a toast), alert/ticker absorption, auto-pause rules, highlight targets, evening incident lines, goals rendering/tiers/flash/toast, the worst-dish filter, train blockers, owner-covered copy, and the keyboard guard.

### Screenshots

Playwright, fixture saves made with the real sim (scratchpad `shots/r2/`): `01-title-saved`, `02-planning-goals-firstrun`, `03-planning-help`, `04-planning-staff-train`, `05-settings`, `06-service-incident`, `07-service-incident-hover`, `08-service-goals-open`, `09-service-owner-covering`, `10-evening`, `11-evening-shortcut-to-restaurant`, `12-service-keyboard-table`, `13-service-after-respond` (pre-sim: the refusal toast "Unknown command."); live sim: `20-live-planning-goals`, `21-live-staff-train`, `22-live-service-incident` (auto-paused), `23-live-incident-resolved`, `24-live-evening`.

### Contract gaps (round 2)

12. **Incident severity / option outcome tone.** `INCIDENT_RESOLVED` has free text only; the ticker colour is guessed (ignored = bad, else good unless the text sounds bad). An `outcomeKind: "good" | "bad"` would remove the guess.
13. **Option affordability.** `IncidentOption` has no `disabled`/`reason` (e.g. "no porter on", "not enough cash"); the UI can only show the cost.
14. **Training fee and effect** are not described by the contract; the UI shows "£—" until a constant is exported and can't preview the skill gain.
15. **Break length.** No constant for how long `GIVE_BREAK` lasts, so the button can't say "15 min".
17. **Incident start lines.** The sim logs the incident title as a LOG "bad" with an extra "!" ("Whoops, a spill!!"), which duplicates the card. Consider kind "info" and no added "!".
16. **Goal reward paid?** `GOAL_COMPLETED` has only `goalId`; the toast reads the reward from `state.goals`, which assumes the goal is still in the list after completion.

## Round 3 (start picker, career, hands-on, the fork, Empire, Stars)

All four path packages are mounted, and the round-3 sim-core hooks (`3161364`, `54a21a6`) are in use. `sim.ts` still probes them at load (`HOOKS`), so this game also builds against an older sim-core. Every probe is true on the committed sim-core.

### Content
- The sim always cooks with **`fullContent`** (plus `extras.incidentText`/`goalText` in the pack), so a save that names `ff_*`/`fd_*` dishes loads.
- Career employers use the library pack (`careerContent`), because the AI owner picks from whatever it is given.
- The recipe book (`lib/library.ts`) and the suggested starter menu use `inLibrary`. The fast-food section unlocks after the Empire choice and fine dining after the Stars choice.

### Screens

| Screen | What |
| --- | --- |
| Title | **Continue** (owner save) and **Continue career** (career save), each with a save card. **New game** opens the start picker. |
| `StartPicker` | Five starts with a line from the brief (Owner, Apprentice chef, Bar, Waiter, Restaurant manager), plus difficulty and district. Employee starts also ask for a name and a first boss (balanced, premium or cheap). Owner goes on to the old lease screen with the district and difficulty preselected. |
| Career › Planning = `career/MyShift` | Today's status, the four meters, and what the owner did this morning. Also: the week's 7 shift toggles (`TAKE_SHIFT`), ask for a promotion or a raise, a mentor hour, the promotion checklist (rung copy from `careerText`), co-workers with mentor and rival tags, offers (accept or decline), the savings bar, the last payslip, and **Open my own place** (pick a district, preview the perks, `OPEN_OWN_PLACE`). When out of work, the same panel shows the offers with a Next day button. |
| Career › Service | "Watch your shift": the old Service screen, read-only. The player is ringed, incident cards have no buttons ("The boss is dealing with it"), and comp and 86 are hidden. **Play my shift (hands-on)** mounts `HandsOnShift`. **Skip to end of shift** runs the remaining ticks, with the owner answering incidents. Managers and days off only get Watch. |
| `HandsOnShift` | The handson canvas. One 60 fps fixed-step loop runs `updateSession` → `handsOnResults` → `render`. The sim ticks every 1.5 s (a 3-minute service). Keyboard and gamepad come from `createInputSource`. It has Pause, Skip and (for jump-in) **Back to the office**. Shown with `SET_HANDS_ON { role, staffId: "player" }` for the career. |
| Career › Evening = `career/CareerEvening` | Pay, tronc so far, the hands-on score, the meters, the savings bar, the payslip on pay day, the weekly review card (Sundays), a promotion banner, today's career log, and the team. **Next day** calls `finishCareerDay` with the owner's queued evening commands. |
| Handover | `career/HandoverModal`: savings, loan, cash at opening and perks. The owner game then continues under the career save key. `SET_OWNER_PROFILE` gets the player's stats. The manager's cheaper hiring uses `GameState.recruitmentFee`, with `applyWithPerks` as the fallback. |
| Owner › Service | A **Jump in** card (on the pass, on the floor, behind the bar). It mounts `HandsOnShift` (open-ended) until Back to the office or close. |
| Fork | `paths/ForkCard` in the evening. It appears when **day ≥ 365** and either **popularity ≥ 60** or **≥ 90 profitable days**, and only for the owner game (including after a career handover). The choices are **Think about it** (the card returns 7 days later), **Be everywhere** (brand name) or **Be the best**. Empire needs at least 14 trading days of history to calibrate. |
| Planning › **🍔 Empire** tab = `paths/EmpireTab` | KPI row; association and overdraft alerts; the SVG world map (adapted from the sim-empire demo, keyboard-focusable city pins); "money from the flagship" (`TRANSFER_FROM_FOCUSED`); the news log. Side panels: **City** (blurb, facts, country rules, Enter city, Localise, open a company or franchise site per district), **Sites** (Run it hands-on = `FOCUS_SITE`, buy the plot, sell franchise, buy back, remodel), **Brand** (lock the formula, the research tree, the 3 formula presets from `extras.formulas`, recognition bars, campaigns, product launch, franchisee idea, suppliers) and **Contract** (fee, royalty, ad fund, rent ±, attractiveness). Buttons the association blocks are disabled, with the reason as a tooltip. |
| Planning › **⭐ Stars** tab = `paths/StarsTab` | The five prestige-track cards (`criticText.guideNames`); the kitchen card (stress, steadiness, chef reputation, rumours, cosy hint, relaunch, hand back, the El Bulli close); tasting menus (`SET_SET_MENU`, in-season pill); test kitchen; sourcing; bookings and ticketing; stagiaires (paid or unpaid, count); the group (satellites, train head chef, rival); refit (`CLOSE_FOR_REFIT`); last night's log. The Smyth-arc card (back or let go) sits at the top while it is live. It reads `starsView` only. |
| Guide day | `paths/GuideEnvelope`: a sealed envelope, then **Open** reveals the stars (animated), a line from `criticText.guideDay`, the reason, and the year's inspector table. The header badge keeps last year's stars until it is opened. |
| Header | Path badges (Career, Empire, Stars). Career rungs show savings, rung, reputation and mood instead of cash and loan. An **Empire strip** shows sites, meals served, HQ cash, franchisee mood and the association. A **Stars strip** shows the stars, days to the guide, stress, steadiness and streak. |
| Owner Evening | Adds an Empire card (meals, HQ, sweep the till to HQ), "News from the guides" (Stars events) and the jump-in score. |
| `WinScreen` | Uses the GameOver shape. Empire meals or regions win, and Stars dynasty, El Bulli or handed back (text from `criticText.endings`). It has Keep playing (wins) and Title screen. |

### Wiring (state/pathEngine.ts, state/gameReducer.ts)
- `AppState.meta: PathMeta` (state/paths.ts) holds the career, the empire, the stars, the fork, the win, the hands-on session and event lists. `appReducer` runs `settle()` after every transition:
  - **On entering evening, event or gameover**, `eveningHooks` runs once per sim day (`lastPathDay`): `stepCareerDay` (it queues the owner's closing commands), `stepEmpireDay(content, empire, history.at(-1))`, and `stepStarsDay` → `applyStarsEffects` → `FIRE` on `HEAD_CHEF_LEFT`. Then it decides on the fork card.
  - **On entering planning**, it runs once per day (`morningDay`): `beginCareerDay` (the AI owner plans), and for Stars the refit handling.
- **Career service:** every tick runs `ownerIncidentResponses` before `tick`, and career shifts don't stop for incidents.
- **Pack:** `packFor(meta)` is the career library pack, or `withSignatures(fullContent, stars)` on the Stars path.
- **Stars refit:** Planning shows "Closed for the refit". The button takes everyone off today's rota first (`CLOSE_TODAY` pays rostered staff 50%), then sends `CLOSE_TODAY`. `prepareService`'s ×0 footfall is kept only for an ended run.
- **FOCUS_SITE:** it parks the current site's GameState (serialised in `meta.parked`) and recalibrates the model on that site's history when it has ≥ 14 days. The new site gets a parked state if it has one; otherwise it gets a fresh `newGame` with the formula menu at the brand's price index, no loan and the flagship's team.
- **Saves:** see `state/save.ts`. The envelope is `{ kind: "full-plate", v: 1, game, career?, empire?, stars?, meta }`, with each layer's own serialiser. Owner games use `full-plate:save:v1` and career games `full-plate:career:v1`. A bare round 1–2 GameState under the owner key still loads as a plain owner game. Saves are written on day or phase change and on path changes (fork, empire or stars command counters, career day or log).

### Stubbed or thin
- **Rival stars across the group:** satellites never earn stars (sim-stars). "Across the group" means the flagship.
- **Product launch:** it uses a fixed name ("The Big One") and the stretch fit. There is no naming dialog.
- **Franchise sale:** it always goes to the first waiting applicant. There is no applicant picker, and no ownership slider per region.
- **Promoted sites (FOCUS_SITE):** they copy the flagship's team instead of hiring by `staffQuality`. There is no `newGameFromSite` in sim-core.
- **Hands-on summary:** fed into `stepCareerDay` (review pass): the running score is reported each tick (`handsOnScore`).
- **Former colleagues:** the Staff tab lists "Old colleagues" after a handover and hires them with sim-core `HIRE_STAFF` (review pass).
- **Code-split (review pass):** HandsOnShift, MyShift, CareerEvening, WinScreen, GuideEnvelope, HandoverModal, EmpireTab and StarsTab are `React.lazy`; vite `manualChunks` splits react/content/sim-core/paths.
- **Fork (review pass):** also needs the last 28 days in profit; a Sunday evening card says what's missing. Empire buttons are disabled with "Needs £X; HQ can spend £Y". Stars owners get "Close tonight". `?autopilot=0–1` lets handson's bot play the canvas.
- **Empire charts** (monthly sparklines) and the per-site detail drawer from EMPIRE-NOTES are cut.

### Tests (`src/__tests__/round3.test.tsx`, `r3content.test.ts`)
- **Start picker routing:** owner vs career, and all five starts.
- **A whole employee day through the reducer:** the owner plans, the shift runs, `stepCareerDay` runs, and the owner closes the day. `TAKE_SHIFT` re-rosters the player.
- **Fork trigger:** not before day 365, not without the milestone, not in career. The card shows in the evening, Think about it snoozes it 7 days, and Empire forks.
- **Path wiring:** the empire steps once per evening, and a transfer moves till cash to HQ. The stars layer steps.
- **Save envelope:** owner, Empire and Stars round-trip; legacy bare saves load; the career key is separate; envelopes with a future version are rejected.
- **Hands-on:** `SET_HANDS_ON` on start and stop, `PLAYER_COOKED` reaching the live tally, and the career `staffId`.
- **Content:** the full pack round-trips with `ff_*` dishes, the starter menu is library-only, and recipe-book unlocks follow the path.

### Screenshots (scratchpad `shots/r3/`, script `shots/r3.mjs`; fixture saves generated with the real sim)
`01-start-picker` · `02-my-shift` · `03-watch-shift` · `04-employee-handson-shift` · `05-career-evening` · `06-career-next-morning` · `07-fork-card` · `08-evening-after-snooze` · `09-owner-service-jumpin` · `10-owner-jumped-in` · `11-back-to-office` · `12-empire-map` · `13-empire-city` · `14-empire-brand` · `15-stars-tab` · `16-guide-envelope` · `17-guide-envelope-open`. The run had no JS errors.

### Round 3 review: Stars fixes (`d26ab5f`, `ebada83`, `ff57da7`)

| Where | What |
| --- | --- |
| Planning, notices strip (every tab) | **Stock warning** (`planning/StockWarning.tsx`) when the larder **on hand** won't cover sim-core's forecast (`forecastNeeds`) for a menu dish: "📦 Tonight's larder won't cover 4 dishes (2 will be off the menu when the doors open): Duck (none left), Lamb (about 3)…", then "Deliveries arrive tomorrow morning, so tonight cooks from what's on the shelf." Buttons: **Order to cover tomorrow · ≈£X** (sim-core `suggestedOrder` → ORDER_STOCK lines; becomes "✓ Ordered") and **See the larder**. Hidden on day 0 and while closed for a refit. Logic: `tonightRisk()` in `planning/stockNeeds.ts`. |
| Same, Stars in inspection season | The callout turns red with `role="alert"` and a headline: "🕵️ **Inspectors are about — a short menu tonight could cost you a star.**" ("the star" once one is held), plus "3 dishes or more off counts as an off night for the guide. Closing tonight doesn't count against you." (the existing **Close tonight** button). |
| Evening, Stock for tomorrow | In inspection season (for tomorrow) with something short, the card is red and adds "🕵️ Inspectors are about. Run out tomorrow and a short menu could cost you a star." |
| Evening, News from the guides | 📉 the sim-stars `SHORT_MENU` sentence: which dishes were off and that the guide counted an off night. |
| Stars tab, top of the left column | **What's holding you back** (from your last week): the top two criteria below the next star's bar as a pill + one sentence (`starsHints`), the rest under "Also worth a look (n)", a line after a guide day naming the criterion last year's inspectors marked lowest (revealed visits only), and "The inspectors' own marks stay secret until guide day." |
| Staff tab | Hire buttons use `hireCheck` (see "The sim door"). |

Why the button says "tomorrow": `ORDER_STOCK` is delivered the next morning, so nothing ordered in the morning can cover tonight. The honest choices tonight are a shorter menu or closing; the order protects tomorrow. A same-day buy needs sim-core (STARS-NOTES §5.9).

Tests: `src/__tests__/starsReview.test.tsx` (real sim + reducer): `tonightRisk` vs `suggestedOrder`; the plain and the inspection-season warning; no warning when covered; an empty larder in inspection season played through the reducer ends with a named `SHORT_MENU` and one more window entry; the Stars tab hint card; `hireCheck` against sim-core's HIRE at the cash edge (with and without the career fee) and the Hire button's disabled state.


## Round 5 (readability for a 10-year-old at 1280×800)

### Type scale

| Token / rule | Size | Use |
| --- | --- | --- |
| `--fs-base` | 16 px | body copy, Empire side panel |
| `--fs-sm` | 15 px | secondary copy, small buttons, callouts |
| `--fs-xs` | 14 px | **the minimum for any sentence**: hints, subtitles, table cells |
| `--fs-label` | 15 px | panel labels (KPI and track labels, big-number labels) |
| `--fs-micro` | 13 px | tiny chrome only: tab badges, initials, clock ends, caps counters, `.term__real` |
| canvas | ≥ 13 CSS px | `RestaurantView` (`CANVAS_MIN_PX`) and handson `render.ts` (`MIN_TEXT_PX`) floor every label; both draw in CSS pixels at the container size |

**Nothing on screen is below 13 px.** Two guards:

- `src/__tests__/typeScale.test.ts` (vitest): tokens, every CSS `font-size`, inline TSX `fontSize`, and the canvas label sizes in both renderers.
- `scripts/type-audit.mjs` (Playwright): walks 25 screens (title, start picker, lease, the four planning tabs, help, settings, service, evening, fork, game over, win, the Empire tab and its three panels, Stars, my shift, watch, hands-on, score card, career evening) at 1280×800 and fails on any rendered text below 13 px: DOM text by `getComputedStyle`, SVG text times its on-screen scale, canvas text through a `fillText` probe. Screenshots at deviceScaleFactor 2.

  ```
  pnpm --filter @full-plate/game build
  node packages/game/scripts/type-audit.mjs     # starts `vite preview` on :4173 if nothing is there
  ```

  Env: `FP_AUDIT_SHOTS` (screenshot dir, default `scripts/.audit-shots`), `FP_AUDIT_MIN` (13), `FP_AUDIT_ONLY` (comma list of screen names), `FP_AUDIT_URL`, `FP_AUDIT_SKIP_GEN=1`. The saves it loads are built first by `scripts/audit-saves.gen.ts` (real sim, run through `scripts/vitest.audit.config.ts`; not part of `pnpm test`). Exit 1 when anything is too small or the page throws.

### The Term convention

Trade words stay (the brief wants real economics) but never stand alone. `lib/glossary.ts` holds each one as `{ term, plain, explain }`; `components/Term.tsx` shows it:

- `<Term id="royalty" />`: the plain label ("Money the brand gets from each shop") with the real word in small text beneath (`.term__real`), and `term: explanation` as the tooltip. Use it for labels: KPI keys, fact lists, contract rows, card titles.
- `<Term id="covers" inline>guests</Term>`: a dotted-underline `<abbr>` (focusable) whose tooltip is the term and the one-liner. Use it inside sentences.
- `children` replace the plain label; the real word is kept either way.

Add a word to the glossary before using it in UI copy. Covered so far: covers, footfall, prestige, popularity, margin, 86, takings, tronc, the four menu-matrix quadrants, food guides, stagiaires, consistency, and the Empire words (royalty, ad fund, franchise fee, rent on your land, take, franchise, company-owned, licence, standardisation, recognition, saturation, cost index, HQ cash, the development facility, overdraft, the association, franchisee mood, margin 7 days, crew skill, property, remodel). RevPASH, GP%, amortisation are not on any screen.

### Empire side panel

Three tabs instead of four: **🏪 My shops** (the picked city: facts, country rules, open a site; then every site), **🍔 The brand** (formula, presets, recognition, campaigns, suppliers) and **💷 Money** (HQ money and what it can spend as two big numbers, the move-from-the-flagship control, which used to sit under the map, and the franchise contract). Each site shows three big numbers (profit this week, sales a year, how alike) with the real term beneath, instead of one 12 px line. Every control from round 4 is still there (`empireFocus.test.tsx` checks them). Map labels are 13.5–14.5 px on screen.

### Other layout fixes for the bigger type

- Planning › Menu with the goals sidebar: each dish row is two lines (name and facts, then price, margin and buttons); it was five columns that broke the name a word a line.
- Hands-on bar may wrap the key hints onto a second line; the clock track keeps 12:00 and 22:00 apart. The hands-on header is 80 px (was 64) so 13–14 px ticket slips fit.
- Result (audit, `FP_AUDIT_MIN=13`): 1331 text runs below 13 px before (12.5 px `--fs-xs` everywhere, 10–11 px canvas labels, 10.5 px SVG), 0 after, on every screen.

### Contrast

WCAG AA (4.5:1) is checked in `src/__tests__/contrast.test.ts` against the live tokens. Changes: `--ink-faint` `#72675c → #6a5f54` (was 4.4–4.5:1 on cream-deep and the tomato/plum washes); new `--sky-deep` (porter avatar, white 5.1:1; was 3.5:1) and `--amber-deep` (score-card "work on" badge, white 5.4:1; was 2.2:1); canvas faint labels use `#6a5f54` / ink-soft (were `#8f857a`, 3.3:1 on the kitchen tiles); menu-matrix axis labels use ink-soft. Tomato `#c4412b` and basil `#3c7a37` already pass (4.6 / 4.8:1 on cream; white on them 5.1 / 5.2:1).

### Round 5 review

- **`<Term>` tooltips are keyboard-accessible.** The explanation was a `title` attribute (never shown on focus, unreliable in screen readers; the block form wasn't focusable). Both forms are now `tabIndex=0` with `aria-describedby` → a `role="tooltip"` span shown on `:hover`/`:focus`/`:focus-within` (no fade: a fading tip read through to the text beneath). In tests, strip `.term__tip` before matching `textContent` (`visibleText` in `empireFocus.test.tsx`).
- **Service canvas:** table numbers draw after people and staff (`drawTableNumbers`, paper ring); a full room hid 7 of 11 badges.
- **Menu matrix:** labels try above then below their dot, avoid the quadrant titles, the axis label and other dots, are clamped inside the chart and cut at 22 characters (`shortName`); hover still labels any dot.
- **Empire:** the city card's "(collapse below £400k)" (stale: it ignored the price level and showed with no shops) → "(a shop below £X is in trouble)" in today's pounds, or "no shops yet". Each Franchise button carries a verdict ("they'd do fine / only just get by / lose money"; basil-deep / amber-deep / tomato-deep on paper, all ≥ 4.5:1).
- Audit after these: 25 screens, 0 text runs below 13 px, 0 page errors.

## Round 7 — A (career and hands-on UX)

Audit: `docs/UX-AUDIT-R7.md` § A (2 P1, 9 P2, 8 P3). Screens at 1280×800 and 1024×768 with touch emulation (iPad
landscape); before/after shots in scratchpad `shots/r7/a/{before,after}/`, scripts `career.cjs` (screens + a tap-target,
text-size and contrast probe) and `touchplay.cjs` (a touch-only playthrough: onboarding → fridge → USE → prep → chop).

| Where | What changed |
| --- | --- |
| Hands-on, touch (A1, P1) | `lib/touchControl.ts`: tap a station to walk there (handson `steerToward`), press the station she's at — or anywhere while a verb runs — as USE (held while the finger is down, so a tap chops and a hold cooks/pours), tap a slip to go to the fridge. Big **USE** (88 px) and **Drop** (62 px) buttons in a column at the far right over the back-bar shelves. Pointer events with capture, presses latched for one read, `touch-action: none`. Touch is on when `(pointer: coarse)` matches (`lib/device.ts`) or after the first touch on the canvas; key hints hide and the canvas says **USE** instead of **E** (`HandsOnView.keyLabel`). |
| Hands-on, onboarding (A2, P1) | `lib/onboarding.ts` + the overlay in `HandsOnShift`: three steps with a spotlight and a pointer card — **Grab a slip** (rail), **Cook at your station** (her appliance), **Send it to the pass** — per role (server and bar get their own three). Shown once per save and role (`full-plate:onboard:v1:<role>:<seed>` in localStorage; a blocked store just shows it again), **Skip** at any step, replay from the **?** button. The shift waits while it is up. `?autopilot` pages through it every 2.5 s. |
| Hands-on bar (A3, A10) | One row at 1024 px: kicker is the station label only (`shiftKicker` → "Your shift · Sides · Desserts"), no duplicate points (the canvas HUD has them), key hints hidden on touch and below 1100 px; **?**, Pause and Skip are 44 px. The world went from 23 px to 32 px tiles at 1024×768. |
| Canvas (A4, A5) | Her station's appliances: dashed tomato outline and a **Yours** tab. Tables: a mood face (happy / flat / cross at 60% / 30% patience) and a 5 px ring over a faint track. Slips: a draining wait bar along the bottom in the head colour. |
| Canvas (A12–A15, R6 P3s) | "PASS" moved to the counter's left end; NPCs drawn clear of the player (`avoidPlayer`); a toast born on a head rises beside it; the sous chef **sets off when a slip falls due** and waits under it (HANDSON-NOTES Round 7). |
| Score card (A7, A8) | Spans the evening: result (stars, headline, notes) beside a ticket-style **Next shift, try this** — the coach's tip at 20 px (E → USE on touch, `forDevice`) and one sentence from the night's numbers (`nightCoaching`: "Three plates at 89% tonight — about two more plates would have earned a second star", using `ShiftSummary.nextStarAt`). The page heading became "Evening at <restaurant>"; the shift's numbers are a short list; "bond -1" is words ("just met"). |
| My shift (A9, A10, A19) | Why promotion/mentor are grey, as visible text under the buttons; 44 px buttons, 48 px weekday toggles; disabled buttons dashed at 0.62 opacity; "You're on today" is one short sentence (first shift: "starts with a quick how-to"). |
| Start picker | Back is 44 px. |
| Lazy chunks (A16) | `components/Skeleton.tsx`: a page-shaped placeholder with a slow sheen (still under reduced motion) instead of "Loading…" (App's `Loading`). |
| Keyboard | handson input ignores keys whose target is a button or field (`onControl`), so Enter/Space press Next, Pause and Skip during a shift. |

Shared files: theme.css additions are appended under `/* R7-A */` (no tokens or classes renamed or removed);
`components/Skeleton.tsx` is new; App.tsx's `Loading` now renders it (one line).

Numbers: HandsOnShift chunk 84.1 → 95.9 kB (budget ~170). Type audit (`FP_AUDIT_URL` on a private port): 27 screens,
0 text runs below 13 px, 0 page errors. Probe after (per screen, 1280 / 1024-touch): every career control ≥ 44 px
except the header's Settings (C) and the watch view (B's Service.tsx, A11); the two remaining sub-4.5:1 runs are
the disabled promotion/mentor buttons (now ~3.9:1, disabled controls are exempt), with their reasons as text.

Tests: `src/__tests__/round7.careerUx.test.tsx` (onboarding steps, storage once per save/role, card placement and
spotlight; the overlay in `HandsOnShift` once per save, Skip, replay, the touch switch; the touch controller on a real
session; coaching; the sous chef's lead-in over three bot shifts through the reducer) and handson `test/r7.test.ts`.

Still open: the career start button sits ~1,400 px down the start picker at 1024×768 (A17); the watch view's small
"Play my shift" and its "Break" buttons on a read-only career view are B's (A11); slip pills can crowd "TABLE n"
on a 132 px slip.

## Round 7 — B (the owner's daily loop)

Audit: docs/UX-AUDIT-R7.md § B (4 P1, 10 P2, 6 P3). Every P1 and P2 in my surface is fixed; the shell items (toast
anchoring, Save & quit / ⚙ at 34 / 32 px) belong to agent C.

### What changed

| Where | What |
| --- | --- |
| Planning, Service, Evening | **Three beats.** `components/DayRhythm` (☀️ Get ready → 🍽️ Service → 🌙 Evening; done beats ticked, the current one ringed in its colour, `aria-current="step"`) heads Planning and Evening and sits compact at the top of the Service side panel. It replaces the caps "MORNING" / "EVENING · DAY 22 · …" eyebrows (the date stays in the status bar and as the Evening heading's tooltip). |
| Planning, Evening | **One primary button, always bottom-right.** `.actiondock` is sticky at the bottom of the scrolling page: Planning's hints + **Open for service →** (was below the fold on every tab at 1280×800 and 1024×768), Evening's average spend + **Next day →** (was top-right). |
| Planning › Menu | Opens on **📋 Today's menu** (the dish list, full width). **📊 Menu matrix — for experts** brings back the 2×2 and its legend beside the list. The choice is remembered per browser (`localStorage` `full-plate:menuView:v1`, try/catch; list when blocked). The matrix + legend are `planning/MenuMatrixPanel` (React.lazy, 4.1 kB chunk); `QUADRANT` moved to `planning/quadrants.ts` and is re-exported from `MenuMatrix`. The ✕ that removes a dish asks once (Remove / Keep). |
| Planning › Stock | A summary line ("Next service: about 117 guests. 14 things will run short — tap Fill what's short, then Place order.") and, per ingredient, **"You'll need about 31 — you have 23. Order 8 more."** (`forecastLine` in `lib/dayLoop.ts`; need rounds up, stock rounds down, orders count as "+ N coming"). Fixes the raw floats ("16.508", "short 7.440000000000001"). The column is "Next service". |
| Planning › Staff | **Who's on this week** (`planning/RotaWeek`), full width above the team: a row per job, a column per day (today marked), a face per person. Two or more in one job on a day = amber cell with "×2"; nobody = red "You". Under it, in words: "Two chefs on Fri, Sat and Sun — the extra shifts cost about £559 a week." (`doubledShifts`: every shift but the dearest each day, i.e. the least she'd save). After a losing fortnight (`meanProfit` over `ROTA_ADVICE_DAYS` < 0, the round-5 rule) the note turns red. The person cards' rota buttons on a doubled day are amber-deep with "another chef is on too". Replaces the "Who's on each day" table of numbers. |
| Planning › Restaurant | Table chips `#8f6436` (white numerals 5.6:1; were 2.5:1). |
| Service | **Live summary**: 🍽️ Served, 😊 Happy (stars), ⏳ Waiting (people in the queue), 🚶 Walked out, each with "▲ 3 this hour" coloured by whether up is good (`hourTrend`, one sample per tick kept in a ref; cosmetic). The walk-out tile flashes when the count goes up. "Takings so far" counts up. The **speed deck** reads ❚❚ Pause / ▶ 1× / ▶▶ 2× / ▶▶▶ 4× (52 px tall; paused turns amber-deep, "Paused"). Jump in moved below the summary, so the clock, speed and summary are first. |
| Evening | **Tonight's money** (`TonightMoney`, exported): "Tonight you made / lost", a 64 px figure with ▲/▼ in basil/tomato that counts up from £0, "£52 worse than last night", guests / walked out / stars / cash in the bank, and the last seven nights as up/down bars (tonight outlined). The P&L table is a `<details>` "Where the money went" (closed; the table and its rows are unchanged). The four KPI tiles are folded into the figure. The tip card is still first (tests unchanged). |
| GameOver | The cause in one sentence from her last fortnight (`gameOverCause`): "You lost money on 11 of your last 14 days, mostly because wages took £6 of every £10 that came in (two chefs were often on the same shift)." (wages / food / rent and bills / loan; the doubled-up clause when `rotaAdvice` holds). The bank's rule follows in small text. Buttons: Title screen · New game · **Play this start again** (same seed; the seed is only in its tooltip). **No "try again from last Monday"**: a game over deletes the save and nothing keeps a weekly snapshot; that would need a second save slot. |
| Morning post | Effect chips carry ▲/▼ as well as colour; "footfall" → "people passing". |
| Micro-feedback | `MoneyText countUp="change" \| "mount"` (eases over 650 ms; off under prefers-reduced-motion and where `matchMedia` is missing; `data-pence` and the accessible name are the final value). Ghost buttons get a pressed state; rota toggles press down. |
| Tap targets | On `.planning`, `.evening`, `.actiondock`, `.service__side`, `.gameover`: buttons ≥ 44 px tall, steppers and ✕ 44×44, rota days 44, Break / table list / goals toggle 44. Career, paths and the shell keep their sizes. |

Styles: one block at the end of theme.css under `/* R7-B */` (add-only; new tokens `--beat-morning/-service/-evening`).
Pure selectors: `lib/dayLoop.ts` (`forecastLine`, `wholeHave/wholeNeed`, `rotaWeek`, `doubledShifts`, `daysPhrase`,
`losingFortnight`, `lastNights`, `versusYesterday`, `gameOverCause`); `sim.ts` re-exports sim-core's `rotaAdvice`,
`meanProfit`, `ROTA_ADVICE_DAYS`. No sim rule or command changed.

### Numbers

- Probe (`shots/r7/b/shoot.cjs`, 1280 / 1024): targets < 44 px Menu 22 → 4 / 12 → 3 (left: the shell's Save & quit and ⚙, and the inline `margin` glossary word), Staff 16 → 2, Stock 9 → 2, Service 12 → 2–3 (⚙, the inline "Served" word, the toast's ✕), Evening 7 → 5 (shell 2, inline glossary words 2–3), GameOver 3 → 0. Contrast: Restaurant 6 → 0. Text < 13 px: 0 → 0.
- Type audit (`FP_AUDIT_URL=http://localhost:4792/`): 27 screens, 0 text runs below 13 px, 0 page errors.
- Bundle: main JS 171.5 → 178.7 kB (+7.2), main CSS 75.0 → 85.6 kB (+10.6); the matrix is a 4.1 kB lazy chunk.

### Tests

`src/__tests__/round7.dayLoop.test.tsx` (14): the Menu list/matrix toggle (default list, lazy matrix appears, choice
remembered, back to list), remove asks once; `forecastLine` (short / ok / coming / idle / opening, rounding) and the
Stock tab on a real played day (fractional stock, no fraction shown, every row's line); `rotaWeek` / `doubledShifts`;
the week strip's doubled and empty cells, labels, note, red after a losing fortnight; doubled marks on the person
cards; `TonightMoney` (lost, ▼, vs last night, 7 bars, tonight's bar) and `MoneyText countUp` keeping the final value;
`gameOverCause` for wages + doubled shifts, food, rent, an empty room, no history; GameOver renders the cause and no
"seed"; `hourTrend`; `DayRhythm`.

### Screenshots

Scratchpad `shots/r7/b/before/` and `shots/r7/b/after/`: `{1280,1024}-planning-{menu,staff,stock,restaurant}`,
`-planning-menu-matrix` (after), `-planning-first-day`, `-service-1x`, `-service-paused`, `-evening-after-service`,
`-evening-{rota,overstock,dog}`, `-evening-rota-why`, `-evening-rota-full` (full page), `-gameover`; `report.json` in
each holds every probe offender.

### Left open

- Toast anchoring (bottom-centre over the service queue at 4×) and the status bar's 34 / 32 px buttons: shell (C).
- "Try again from last Monday" needs a weekly snapshot save slot (save.ts) — not built.
- Inline glossary words are 17–19 px tall targets (inline text; WCAG exempts it).
- Notices (stock warning, worn-out) still take ~250 px above the tabs on a bad morning; the dock keeps Open visible, but the tab content starts low at 1024×768.

## Round 7 — C (shell, onboarding, Stars and Empire)

Audit: docs/UX-AUDIT-R7.md § C (5 P1, 9 P2, 8 P3). Shots: scratchpad `shots/r7/c/{before,after,after-large}/` (script
`r7c/shots.mjs`, 1280×800 and 1024×768, with a `metrics.json` of small targets, contrast and overflow per screen).

### New tokens and shared classes (theme.css `/* R7-C */`)

| Token / class | Value / use |
| --- | --- |
| `--tap` | 44 px: the smallest tap target on the shell, start screens and path screens |
| `--awning` | red-and-cream stripe (the shop awning): top edge of the title, header and win screen |
| `--hero-num` | 44 px (48 with Bigger text): the one big number on a hero card |
| `--cheer` | `#fdf0c9`: celebration wash (win card halo, the board's pick) |
| `--verdict-fair/thin/loses` | basil-deep / amber-deep / tomato-deep (franchise verdict badges, on their washes ≥ 4.5:1) |
| `:root[data-text="large"]` | Settings › Text size › Bigger: `--fs-*` ×~1.12 (16→18, 15→17, 14→15.5, 13→14.5; h1–h3 +3–4 px) and the old hard-coded 17–24 px rules bumped |
| `.btn--tap`, `.iconbtn--tap` | 44 px min height / 44×44 (opt-in; the global `.btn`/`.iconbtn` are unchanged for the other surfaces) |
| `.hero` (+ `.hero__num`) | a card with one big number and one chart-like element (Empire side tabs) |
| `.verdict--fair/thin/loses` | coloured badge with an icon |

No existing token or class was renamed or removed. Two global behaviour changes: `.term__tip` is `display:none` until
hover/focus (the hidden tips widened Planning and the Empire by up to 137 px), and `.tab` is ≥ 48 px with an icon slot.

### What changed

| Where | What |
| --- | --- |
| Title | Original SVG shopfront (`components/Shopfront.tsx`; the only motion is the steam, off under reduced motion). **Continue** is a big card with the save inside it (`aria-label` "Continue", the save as its description); **New game** asks first when a save exists; **How do I win?** opens the explainer. |
| `components/GoalExplainer.tsx` | "How do I win?": two paths, an original picture each (`EmpirePicture`, `StarsPicture`, also on the fork card), three lines each. From the title and the fork (`atFork` changes the first line). |
| `components/Dialog.tsx` | `Dialog` (Escape/backdrop close, focus in and back, ✕ 44 px) and `ConfirmDialog` (`role=alertdialog`, the safe answer focused first). Used by the settings sheet, the explainer and both "Start a new game?" confirmations. |
| Start picker | Five cards: icon disc, one plain line, "🎮 what you play", a 3-pip road-to-your-own-place meter. Heading "Who do you want to be?". Difficulty is `components/DifficultyPicker.tsx` (🧸 Cosy / 🙂 Normal / 🌶️ Hard, one child-readable line each), shared with the lease screen. 5 columns at 1024 too. |
| Header (`StatusBar`) | Awning stripe; a day chip; cash with "▲ made £X yesterday" / "▼ lost …" (`history.at(-1).profit`); one **Settings** button (icon only ≤ 1180 px). Props are now `onQuit` / `onNewGame` (absent during service). |
| Settings (`components/Settings.tsx`) | A sheet: Text size (Normal / Bigger), Sound (On / Off), Service starts at (1× 2× 4×), the pause checkbox, then "Your game saves itself every morning and every evening", **Save and go to the title screen** and **Start a new game…** (confirm). During service: a note instead of the two buttons. |
| `lib/settings.ts` | Adds `sound` (default on) and `textSize` (`"normal" \| "large"`); old stored settings load with the defaults. `applyTextSize` sets/removes `data-text="large"` on `<html>`; `getSettings()` applies it on first read, and `main.tsx` calls it before the first render. |
| `lib/sfx.ts` | `playSfx("tap" \| "good" \| "open" \| "win")`: Web Audio triangle blips, no files; a no-op when Sound is off or Web Audio is missing. Used by good toasts, the fork choice, the guide envelope and the win screen. UI-only, never touches the sim. |
| Tabs | Icon + word on every tab: `TabDef.icon`, else a leading emoji split off the label, else `TAB_ICONS[id]`. The icon is `aria-hidden`, so tab names are unchanged for tests. Stronger active state. |
| Toast | Round icon badge, 44 px ✕, a chime on good toasts. |
| Stars tab | **Hero:** the guide card (stars, the days-to-guide number, a year strip with the inspection season hatched and "today" marked, one sentence that changes in season) beside **What's holding you back**. Then **Your last 60 nights**: one square per night from `stars.consistencyWindow` (the kitchen's own record, never the inspectors'), steady / wobbly / bad, with counts and steadiness. The other four guides follow, smaller. Selectors: `lib/starsStrip.ts` (`nightStrip`, `guideYear`; "bad" is the sim's own off night, `OFF_NIGHT_DROP`). |
| Empire side tabs | **My shops:** "N shops open" + a stacked bar per city (own / franchise / licence; tap a row to pick the city), then the city card, then **Shops in {city}** (the one you run first, five at a time, "Show all N"). **The brand:** "N of 5 regions know your name" + a bar per region with the win line + a meals line. **Money:** HQ's last 30 days + a bar per month from the board minutes. Franchise verdicts are badges. Map pins have a 26-unit invisible hit circle (≥ 44 px on screen). `shopsByCity` is exported. |
| Board meeting | A calendar-leaf date in the banner; a bar under each money line; the decision in its own amber box with a bigger question; option cards with a "💡 The board's pick" ribbon (the "Board's tip" line stays); Skip 44 px. |
| Guide envelope | The inspectors' table has a column per criterion; a chime on opening. |
| Win screen | Confetti (twice, off under reduced motion), "You won!", the final figure (meals, or stars at your best), **the journey** (`journey()`: opened, the fork, first franchise, 100th shop, first star, three stars, the ending; sorted by day), centred KPI tiles, **Save a picture** (a 1200×630 canvas card → PNG download). |
| Fork card | The explainer's two pictures; "How do I win?" opens the explainer over the card; 44 px buttons. |

### Bigger text at 1024 px

Checked on every screen above at 1024×768 and 1280×800 (`after-large/`): no horizontal overflow, no text below 13 px.
At ≤ 1180 px with Bigger text the planning tabs drop their icons and narrow, and the Menu tab's two columns may shrink
(`:root[data-text="large"] .menu-layout`, scoped to Bigger text only).

### Checks

- Type audit at 1280: `FP_AUDIT_TEXT=large` runs it with Bigger text. It now also visits the goal explainer and the
  new-game confirmation (29 screens). Both runs: **0 text runs below 13 px, 0 page errors**. Settings closes with
  Escape in the script (the sheet is a modal).
- Tests: `r7shell.test.tsx` (settings persistence and old settings, `data-text` on and off and on first read, sheet
  close, save-and-quit, new game confirm/cancel, the in-service note, the explainer from the title and at the fork, the
  title's Continue and New game confirm, ConfirmDialog Escape/backdrop) and `r7paths.test.tsx` (`nightStrip`,
  `guideYear`, the Stars hero order, `shopsByCity` + city pick, brand and money heroes, verdict badges, the board's pick
  ribbon, the win journey).
- Main chunk 171.5 → 185.6 kB (+14.1 kB; Dialog, Settings sheet, GoalExplainer and Shopfront are in it). Stars, Empire,
  board and win changes are in their lazy chunks.

## Round 7 — review (conventions after the merge)

- **Sheets hold the clock.** Any `aria-modal="true"` dialog (`lib/modal.ts` `modalOpen()`) pauses Service's ticks and
  the hands-on shift, and owns the keys (`shortcutsBlocked`, handson `onControl`). The hands-on onboarding is
  `aria-modal="false"` and has its own hold. When a sheet closes during a shift, or a bar button is pressed with a
  pointer, focus goes back to the canvas so Space/E use a station.
- **Confirms focus the safe answer** (C's `ConfirmDialog`, B's inline Remove → Keep), and Keep returns focus to the
  control that asked.
- **Toast placement.** Bottom-centre, above `.actiondock`; during service it sits at the top of the floor under the
  PAUSED badge (`toastPlacement`), never over the pavement queue or the speed deck.
- **Term tips flip** leftwards when they would run off the right edge (`placeTip`, `data-flip`): no sideways scroll
  while a tip shows.
- **The planning bar** is two rows at every width: day strip + heading, then tabs + help (B's ≤ 1180 px layout).
- **At ≤ 1180 px**: the Menu is one column (matrix ≤ 460 px above the list); Stock folds Keeps and Unit cost under the
  ingredient; Staff stacks the team above the job hunt (person cards ≥ 340 px). No large-text-only layout rules remain.
- **Start picker**: the start button lives in an `.actiondock` with the choices summed up; the lease shows a picked
  difficulty as a reminder with Change.

## Round 8 — A (maps)

The owner asked for "better maps". The world stays invented (same 5 regions, 12 cities, ids and countries); what
changed is how it is drawn and used. Shots: scratchpad `shots/r8/a/{before,final,final-large,probe}/` (scripts
`r8a/shots.mjs`, `r8a/probe-maps.mjs`, `r8a/drag.mjs`).

### Files

| File | What |
| --- | --- |
| `screens/paths/worldGeo.ts` | Geography and maths only: coastlines (a dozen hand-placed points per landmass, three rounds of seeded midpoint displacement, Catmull-Rom curves), forest/desert patches, scattered trees and dunes, peaks, hills, rivers, region label spots and halo ellipses, `LABEL_SIDE`, `cityPos`, and the pan/zoom functions (`clampView`, `zoomAt`, `centreOn`, `toScreenPct`, `routePath`). `hash32` (FNV-1a) for stable placement. No `Math.random` anywhere. |
| `screens/paths/WorldMap.tsx` | `WorldMap` (Empire), `CityMap`, `cityMix`, `supplyRoutes`, `rentLevel`, `ShopIcon`. |
| `screens/paths/mapParts.tsx` | `MapLegend`/`LegendItem`, `CityBoard` (the tiled district map), `footfallWord`, `districtRent`. No sim-empire import, so the Stars chunk stays lean. |
| `screens/paths/StarsMap.tsx` | The Stars path's map (`starsPlaces`, `homeCity`). |
| `screens/paths/map.css` | Every map style. Map-only colours are variables on `.worldmap, .citymap, .starsmap, .legend` (`--map-sea`, `--map-land`, `--map-coast`, `--map-route`, `--map-halo`, `--map-halo-won`, …). Own/franchise/licence reuse `--tomato/--amber/--plum`; "won" is basil; focus rings `--sky-deep`; tap size `var(--tap, 44px)`. Nothing was added to theme.css. |

### How the world map is built

- **Two layers.** An SVG scene (sea gradient, a faint graticule, recognition halos, two pale depth bands drawn as wide
  round-joined strokes of each coast, land, forest/desert patches clipped to their landmass, terrain symbols, rivers,
  scandal outlines, supply routes, a compass) under an HTML layer of region labels and city pins. Pins are real
  `<button>`s, 44×44, centred on the city, with the name beside them in CSS px. Zooming never shrinks a label (the
  type audit has nothing to find), and the pins are in the tab order in content order.
- **Pins.** A paper disc with a donut of own / franchise / licence and the shop count; a striped badge while any are
  being built; a gold crown on the HQ city; 🍳 on a commissary hub; a small dot for an entered city with no shops, a
  hollow grey dot for one not entered, dashed for forced out. The picked city has a blue ring (`aria-pressed`).
  Accessible name: "Harbourton, Albrenn: 24 shops (1 your own, 23 franchise), 3 being built, your HQ".
- **Tooltip** on hover or focus (`role="tooltip"`, linked by `aria-describedby`): shops by kind, rent level
  (£/££/£££ from `costIndex`), the region's recognition, entry cost if not entered.
- **Halo** (replaces the bar under each region): a radial glow round the region, amber, green once recognition ≥ 60,
  opacity 0.15 + 0.6 × recognition/100 (nothing below 3). The label under each region name says "known 67 ✓".
- **Routes**: a dashed, gently curved line from the hub to every city with shops (open or building). The hub is HQ's
  city; in a region that has a commissary (and isn't HQ's) it is that region's busiest city (green route).
- **Pan/zoom**: wheel (zoom about the cursor; at 1× zooming out — or at 4× zooming in — the wheel scrolls the page
  instead), drag, two-finger pinch, and +/−/reset buttons (44 px, top left). Clamped to 1–4× and to the map's edges,
  so it can't be lost. `touch-action: pan-y` at 1× (a finger can still scroll the page), `none` when zoomed. A drag
  that starts on a pin pans and does not pick. A pin pushed off the frame is transparent and unclickable but stays
  focusable; focusing it re-centres the map. A minimap (bottom right) shows the view while zoomed.
- **Map key**: a 44 px "Map key" toggle (`aria-expanded`) over a row of swatches. Open by default when the map is at
  least 720 px wide, folded when narrower.

### City map

Tapping a pin (or a city row in "My shops") swaps the world for that city: ← World map, the name, country and region,
chips (shops, rent, known), then `CityBoard`: inland districts side by side, the seafront full-width along the bottom
with the sea under it. Each tile: name, "👣 Very busy / Busy / Steady" (content footfall ≥ 100 / ≥ 80 / less), rent
(content `monthlyRent` × city `costIndex`: < £2,400 cheap, < £3,300 middling, else pricey), a shop icon per shop (up
to 12, "+N"; awning in the owner colour, dashed while building, a star on the one you run) and **+ Open here** (free
district) / **+ Open another**. That button switches the side panel to My shops, scrolls to the district's
open-site row (`data-opensite`), flashes it and focuses its first enabled button: the existing flow does the rest.
A city not entered shows "Not entered yet · Enter {city}…", which goes to the Enter button (`data-enter-city`).

### Stars map

`StarsMap` sits under the prestige tracks: the home city's `CityBoard` with every restaurant as a pin (flagship with
its stars, satellites "no stars", the rival with its stars), a locator of the Isles, last guide's revealed visit
count, and the latest two rumours headed "Overheard (might not be true)". In inspection season the flagship's
district gets a plum edge and "🕵️ Inspectors are about". Nothing hidden is read (STARS-NOTES "What the UI may show").

### Numbers

- Chunks: EmpireTab 33.4 → 47.2 kB, StarsTab 18.9 → 23.9 kB, plus a shared `mapParts` chunk of 10.0 kB JS (both
  paths) and 15.5 kB CSS. Empire in total +23.8 kB, Stars +15.0 kB. Main chunk unchanged.
- Tests: `round8.maps.test.tsx` (14): every city on land in its own region; view clamps; every city a focusable
  button with a name; tooltip; zoom buttons clamp and disable; routes only to cities with shops (and from a
  commissary); the key toggles; picking a city shows its districts and Back returns; Open here focuses the side
  panel's row; a city not entered offers Enter; the Stars map pins every restaurant; placement is stable; a hidden
  visit never shows; map styles stay out of theme.css. Game 291 tests, all packages green.
- Type audit: two new screens (`47-empire-map-zoomed`, `48-empire-city-map`): 31 screens, 0 runs below 13 px, normal
  and Bigger. Probe (`r8a/probe-maps.mjs`, the R7 probe's metrics) on the world map, zoomed, tooltip, city map, a
  city not entered and the Stars map at 1280/1024 × normal/Bigger: 0 targets < 44 px, 0 text < 13 px, 0 contrast
  failures, 0 sideways scroll. "Covered" hits left are the Map key sitting under the action dock until scrolled.

## Round 8 — B (interface system)

Brief: make the whole game look designed, not generated, while staying light, friendly and high-contrast for a
10-year-old (Round 11b: the player is 14, the target 12+; see "Round 11b — age 14"). Structure from round 7 is kept (pinned bottom-right primary, day strip above the tabs, settings sheet
holding the clock); this round is tokens, icons, components and a restyle. Styles: the token block at the top of
`theme.css` (rewritten, add-only) and one block at the end under `/* R8-B */`.

### The look in one paragraph

A faint kitchen-tile grid on the **page tier only**; flat paper **panels** with one header row over a hairline; the
**header is a dark ink band** under the awning stripe — the game's HUD — with cream text and lighter "HUD" steps of
tomato/basil/plum; chunky **sticker buttons** (2 px ink outline, hard offset shadow) at 44 px, 52–56 px for the one
primary; **drawn icons** in currentColor instead of emoji chrome; **sentence-case labels** above big Fredoka numbers;
tabular figures in every table.

### Token reference (theme.css `:root`)

Older names stay the source values (`--cream`, `--paper`, `--ink*`, `--line*`, the accents and washes, `--fs-*`,
`--r*`, `--shadow*`, `--gap`, `--beat-*`, `--tap`, `--awning`, `--hero-num`, `--cheer`, `--verdict-*`). The first
`--name: #hex` / `--fs-x: Npx` of each must stay a literal: `contrast.test.ts` and `typeScale.test.ts` parse them.

| Group | Tokens | Notes |
| --- | --- | --- |
| Type roles | `--fs-display` 40 (44 Bigger) / `--lh-display` 1.05 · `--fs-title` = h1 / `--lh-title` 1.12 · `--fs-heading` = h3 / `--lh-heading` 1.2 · `--fs-body` = base / `--lh-body` 1.45 · `--fs-small` = xs / `--lh-small` 1.35 · `--fs-num` 26 (29 Bigger) · `--fw-label` 800 | Roles alias the `--fs-*` sizes, so Bigger text scales them. One `<h1>` per screen at `--fs-title`; game over uses `--fs-display`. |
| Spacing | `--space-1…10` = 4, 8, 12, 16, 20, 24, 32, 40 | 4 px base. |
| Radius | `--radius-xs` 6 · `-sm` 8 · `-md` 14 · `-lg` 20 · `-pill` | Smaller things, smaller corners. |
| Elevation | `--elev-1` (= `--shadow`, resting) · `--elev-2` (= `--shadow-lift`, raised/dock) · `--elev-3` (dialogs, toasts) | Warm brown, never grey. |
| Surfaces | `--surface-page` · `-panel` · `-raised` (#fff) · `-inset` (#f7eedc, zebra/wells) · `-ink` (header) · `--on-ink` / `--on-ink-soft` · `--border-subtle` / `-strong` / `-ink` | Only the page tier is textured. |
| Semantic | `--money-up/-down` · `--success/-fill/-wash` · `--warning…` · `--danger…` · `--info…` · `--own` / `--franchise` / `--licence` · `--hud-up/-down/-pop/-prestige` | Text uses the plain names (deep steps, ≥ 4.5:1); fills use `-fill`. HUD steps are ≥ 6:1 on the band. |
| Charts | `--chart-grid` · `--chart-axis` · `--chart-up` / `-down` · `--chart-1…4` (tomato, amber, plum, sky) | Categorical order fixed, never cycled. own/franchise/licence validated with the dataviz validator: CVD ΔE ≥ 20; amber is < 3:1 on paper so it is always labelled. |
| Controls, motion | `--control-h` 44 · `--control-h-lg` 52 · `--focus-ring` (sky-deep, 4.7:1) · `--focus-ring-on-ink` · `--dur-fast` 150 ms · `--dur` 200 ms · `--ease` | |

### Icons (`components/Icon.tsx`)

24 px grid, 1.75 px round stroke, `currentColor`; play/pause/fast-forward are solid. `<Icon name="x" />` is
decorative (`aria-hidden`, `focusable=false`) — the button or label carries the name; `<Icon name="x" title="…" />`
is `role="img"` with a `<title>`. `ArrowLabel` turns an old `"Next day →"` string into the words plus a drawn arrow
(the name is just the words).

Set: menu, stock, rota, people, chefHat, money (£ coin), stars, empire (globe), shop, restaurant (table), settings,
sound, soundOff, textSize, speed (gauge), pause, play, fastForward, fastest, close, back, forward, chevronDown, plus,
minus, info, help, warning, check, pin, trendUp, trendDown, sun, service (cloche), moon, trophy, smile, timer, walkOut,
key, knife, glass, clipboard, gamepad, heart, chilli, balance, target, chart, calendar.

Where they replaced emoji: planning and Empire side tabs (`TAB_ICONS` now maps ids to icon names; emoji labels still
work as a fallback), the header (Settings, difficulty chip, cash trend, Empire strip), the settings sheet options and
stamp, dialog close/stamps, toasts, the day strip, the speed deck (❚❚ ▶ ▶▶ ▶▶▶), the live tiles, the stock forecast and
order-sheet status, the Menu list/matrix toggle and ✕, steppers (− +), Goals, "What do I do?", Jump in, the covering
banner, the start cards, the difficulty picker (heart / gauge / chilli badges in the difficulty's colour instead of
🧸 🙂 🌶️), title/back buttons, game over, Evening's best/worst dish and money arrow, the career checklist and the
handover stamp. **Emoji stay as content**: dishes, districts, incidents and their evening lines, staff moods, review
sources, advice tips, the win journey, Stars news.

### Component patterns

| Pattern | Use |
| --- | --- |
| `Panel` (components/Panel.tsx) | `.card` + `.card__title` header row: title (h3, optional icon), `sub` in soft ink, `action` pushed right, a hairline under it. Old `.card__title` markup gets the same look. |
| `StatTile` | `.kpi` label (sentence case, `--fw-label`, ink-soft) above a `--fs-num` number; optional delta chip (`.chip--up/down/flat`) with a trend icon **and** words. `.kpi`, `.bignum`, `.counter`, `.livesum__tile` share the tile look. |
| Buttons | `.btn` secondary (paper, ink outline) · `.btn--primary` · `.btn--green` (money confirm) · `.btn--ghost` · `.btn--danger` (new, outlined red) · `.btn--xl` = the screen's one primary. All `min-height: var(--control-h)`; xl `--control-h-lg` (56 in the dock). Hover lifts 1 px, press sinks. |
| Chips | `.pill` is now sentence case (capitalised), with an optional 16 px icon; `.chip` for deltas; `.diffchip--{cosy,normal,hard}`. |
| Tables | Caption (sr-only is fine) + `scope="col"` headers + a `scope="row"` first cell; 2 px ink rule under the header; zebra on `--surface-inset`; totals row with a 2 px ink rule above in Fredoka. `.pnl` and `.stocktable` follow it. |
| Controls | Steppers 2 px outline with Fredoka value; `.seg` toggles on an inset track; `.switch` = an `appearance:none` checkbox drawn as a 72×44 switch (was a 26 px box, the probe's one small target). |
| Callouts / hints | Wash + 1.5 px border + a 5 px edge on the reading side; hints are pills. |
| Charts | A 2 px axis at zero, gridlines in `--chart-grid`, 4 px rounded data ends anchored at the baseline, today ringed with a paper gap. Empire month bars get the same baseline/grid; stacked city bars get a 2 px paper gap between parts. |
| Dialogs / toast | Modal: 2 px ink outline, `--elev-3`, paper banner with a round stamp holding an icon. Toast: ink pill, tone-coloured icon disc. Both animate 200 ms, none under reduced motion. |

### Do / don't (for later rounds)

- **Do** use the R8 token names in new CSS; **don't** rename or delete an older token (A's map.css and C's canvas read
  them via `getComputedStyle`).
- **Do** put an `Icon` in chrome; **don't** add emoji to buttons, tabs, headers or labels. Emoji are for content.
- **Don't** write all-caps tracked labels. Labels are sentence case, bold, `--ink-soft`. (The brief asked for small caps
  above stat numbers; synthesized small caps in Nunito render at ~11 px glyph height, under the 13 px floor in spirit,
  so labels are sentence-case bold instead.)
- **Don't** scope header rules as `.status <descendant>`: the settings sheet renders inside `.status`. Scope to
  `.status__stat`, `.status__end > …`, and keep `.modal { color: var(--ink) }`.
- **Do** keep one primary per screen (`.btn--xl`, bottom-right dock). **Don't** add a second tomato button beside it.
- **Do** put a caption and scopes on any new `<table>`; numbers right-aligned with `tabular-nums`.
- **Do** give every hover/press transition a `prefers-reduced-motion` off switch (the R8 block has one list).

## Round 8 — review (conventions after the merge)

A's and B's sections above are kept as each builder wrote them, in merge order (A then B); C's notes are in
HANDSON-NOTES "Round 8 — C". Where this section and theirs disagree, this one is current.

- **Map styles live in `screens/paths/map.css`**, never theme.css (A's test pins it). The old one-svg map's theme.css
  rules (`.empire__map svg*`, `.pin-hit`, `.empire__legend`) are gone, and so is map.css's block that undid them.
- **Ownership colours are `--own` / `--franchise` / `--licence` everywhere** (B's tokens: tomato / amber / plum).
  `OWN_COLOUR` in WorldMap.tsx is `var(--own)`, `var(--franchise)`, `var(--licence)`, so the map pins, the map key, the
  My shops city bars, the site dots and any chart agree. Amber is under 3:1 on paper: always beside a word.
- **Canvases read tokens**, listed in one place each: `handson/src/palette.ts` (`TOKEN_VARS`) for the kitchen and
  `game/src/canvas/floorPalette.ts` (`FLOOR_TOKENS`) for the owner's floor. A token they read must stay a literal
  colour (or a `var()` alias of one) in theme.css; a miss falls back silently to the default, so `round8.review.test.ts`
  resolves each one. `--awning` must stay a two-colour stripe gradient.
- **The owner's floor is a lazy chunk.** Service.tsx imports `RestaurantView` for types only and loads it with
  `import()` (prefetched in idle time); the frame loop that drives the sim clock starts at once and draws once the view
  lands. Don't add a static import of `canvas/RestaurantView` or `@full-plate/handson/{sprites,layers,palette}` to
  anything in the main chunk.
- **Pills are sentence case in the source.** `.pill` has `text-transform: none` (B's `capitalize` produced Title Case:
  "You Run This One", "Out Of Season"). Write "In season", "Worked"; capitalise a data word in JSX.
- **No all-caps eyebrows.** The career screens' kicker lines use `.panel__eyebrow`; the hands-on kicker ("Your shift ·
  Sides") is sentence case too, and `.caps` is gone. Map region names are the one tracked-caps exception (cartographic
  labels, `map.css`).
- **Chrome glyphs are Icons**: the city map's Back and Open here use `back` / `plus` like the rest of the game.
- **Empire totals** are six tiles at ≥ 1181 px and three a row below (`.empire__stats`).
- **Type audit** measures canvas text drawn into offscreen layers too (C's cached scenes), at the layer's dpr.

## Round 9 — saves

Design and storage: docs/SAVES.md. UI conventions added this round:

- **Title.** The Continue card plays the most recently played slot (its name, day, cash, date; a path or the
  restaurant's name underneath when the slot's name differs). Under it: **Your games** (folder icon + count) and New game.
  One line under the buttons says where games are kept: "Your games are saved to your account ✓" / "Saved on this device
  only — sign in to keep it everywhere" / "Not saved — this browser won't keep games. Use Save to a file." With no
  games, a ghost "Load a save file" button opens the picker.
- **Your games** (`screens/SlotPicker.tsx`, lazy, styles in `screens/slots.css`) is a wide `Dialog`: a card per slot
  (name as h3, path pill, Day N + cash in Fredoka 20, date, "Played 2 days ago · On your account / This device only")
  and dashed "Empty slot" cards up to six. Actions are 44 px: Continue (primary), Rename (inline input), Save to a file,
  Delete (red text; the round-7 `ConfirmDialog` with "Keep it" focused first). Load a save file sits under a dashed rule.
  In "new" mode (New game) it is "Where shall we save your new game?": **Start in an empty slot** first, then each game
  with "Replace with a new game" (asks first).
- **Which one shall we play?** (`ConflictDialog`): two big option cards, the newer one outlined green with a "Newer"
  pill and focused; one line promises the other is kept as a backup.
- **Header save mark** (`components/SaveIndicator.tsx`): a `.shellbtn` before the difficulty chip — cloud "Saved ✓"
  (`--hud-up`), "Saving…" (`--on-ink-soft`), cloud-off "This device only" (`--on-ink`), warning "Not saved"
  (`--hud-down`). Text hides below 1181 px like Settings (44 px icon button, the name stays in `aria-label`). Tap → a
  small sheet (lazy `SaveSheet.tsx`) with one sentence of why and Save to a file.
- **Settings › Save & quit** shows "Saving…" (disabled), then a status line with an icon — "Saved to your account ✓" /
  "Saved on this device only — sign in to keep it everywhere" — and quits 0.9 s later. When nothing can keep the game it
  stays open on "Not saved — use Save to a file to keep this game" with Save to a file and "Quit without saving".
- **Icons:** `cloud`, `cloudOff`, `save`, `folder`, `download` joined `Icon.tsx`. The picker's pencil / trash / upload are
  drawn the same way inside SlotPicker.tsx to keep them out of the main chunk.
- **Copy:** "Saved to your account ✓", "Saved on this device only — sign in to keep it everywhere", "Save to a file",
  "Load a save file". Sentence case; nothing under 13 px (the type audit has the new screens).
- **Chunks:** main JS +10.5 kB (182.8 → 193.2 kB). The store core, the account, packing, files, the picker and the mark
  sheet are lazy chunks; don't import `saveCore`/`saveCloud`/`saveFiles`/`saveCodec` statically from main-chunk code
  (type imports are fine).

## Round 10 — A (decorating)

Theme: make it feel like *her* restaurant. Sim model and balance: SIM-NOTES "Round 10 — A"; catalogue: CONTENT-NOTES.

### The Decorate tab (`screens/planning/DecorateTab.tsx`, styles in `screens/planning/decorate.css`, lazy)

A Planning tab after Restaurant (`TAB_ICONS.decorate = "paint"`; badge `!` when something is tired, else the number
of items coming tomorrow). Two columns at ≥ 1181 px (one below):

- **Your dining room** (Panel, `paint` icon, the style as a basil pill: "Cosy café" / "Plain and simple" / "A bit of
  everything"): the real `RestaurantView` drawing an empty room (`preview: true` hides tickets, staff and the "you're
  cooking" signs) with the **hovered or focused card's item fitted** — tapping a card's name pins it — a caption
  ("Trying out Silk damask — not bought yet." / "This is your room today.") and three StatTiles (prestige and
  popularity from decor, upkeep a day). Sticky beside the cards so the room changes as the pointer moves.
- **Slot buttons**: nine 44 px buttons, icon + word (Floor, Walls, Lights, Seats, Tables, Sign, Plants, Music, Window),
  `aria-pressed`; a blue dot = coming tomorrow, a red dot = looking tired (with sr-only words).
- **Cards** (one per item, cheapest first): name (Fredoka heading) and price; the child-friendly description; effect
  words as plum pills — the style first ("Cosier", "More fun", "Smarter", "Posher"), then "+1 prestige",
  "+1 popularity", "Comfier", "Guests stay longer", "Guests order more"; "Room prestige +2 → +3" when it changes it;
  "Costs £1.00 a day to keep. 1 table closed on fitting night." One state per card: **Buy · fit tomorrow · £950**
  (green), **Coming tomorrow**, **In your restaurant** (the current item, outlined basil), **Keep this one** (cancels
  tomorrow's swap, refund), **Need £340 more** (disabled), **Put it back · free** (the starter).
- **Wear**: the slot's item, when worn or tired, gets a callout above the cards — "**Looking tired** — your squashy
  cushions have lost their shine, so guests notice less and it drags your prestige." with **Refresh · £70**.
- Elsewhere: the header's **style badge** (`pathbadge--style`, only when a style is dominant), a Planning hint
  "Your rugs look tired" / "3 things in your room look tired" (→ Decorate), and the evening's **What happened today**
  rows (`lib/decor.ts decorLines`): "🎨 Your new brass pendants — Guests stayed a bit longer and ordered more.",
  "🪜 The fitters were in — 2 tables were closed tonight…", "🧽 Your gingham cloths look tired — a refresh (£40)…".

### The canvas (`canvas/decorArt.ts`, colours in `canvas/decorPalette.ts`)

`roomLook(content, game)` (memoised per decor object, day and table count) gives each slot's item id and wear band
(0 fresh / 1 worn / 2 tired) and a `key` that joins RestaurantView's static-layer key, so the cached scene is rebuilt
**when the decor shown changes** (a purchase, a preview hover, an item going tired) and never per frame (test: 4
builds over 6 renders with 3 changes). Everything static is painted into the cached scene; only the dust sheets and
the music note are live.

| Slot | Drawn as |
| --- | --- |
| floor | oak planks (starter) · rugs under each table · black-and-white checker · terrazzo chips · herringbone parquet |
| walls | the wall bands' colours + papered/painted side walls: sunny yellow · stripes · wood panels · plum damask with gilt |
| lighting | pendants hung between the tables in each row (lanterns, brass domes, chandeliers with crystals) or fairy-light strings over the aisles; the floor's light pools and the evening glow take the lamp's colour and reach |
| seating | cushions on the chairs · rainbow chairs · leather banquettes with buttons · velvet armchairs |
| tables | gingham check · painted tops with stars · white linen · veined marble (occupied tops are redrawn live the same way) |
| signage | the name board: chalkboard (+ an A-frame on the pavement) · painted green-and-gold · pink neon (glows at dusk) · gold leaf |
| plants | corner pots (starter) · herb pots on the sill · hanging baskets · big palms · a flower wall down the left |
| music | radio · jazz speakers on the walls · jukebox · grand piano, bottom-left; a plum note floats up while it plays (still under reduced motion) |
| window | planters (starter) · cake stands · a lit menu case by the door · a toy train · seasonal flowers |
| fitting night | dust sheets with a cone over the fitters' tables (`closedTableIds`) |

Worn items fade 22% toward `worn`, tired ones 55% with scuffs (and wilting plants, a dim neon). The starter kit paints
nothing new: an undecorated room is the round-8 picture.

**Chunking.** `decorArt` is its own lazy chunk: RestaurantView imports it with `import()` the first time it draws a
room that has `decor` (and the Decorate tab preloads it); until then — and always for undecorated rooms — the
round-8 picture is drawn, and the key change rebuilds the scene once it lands. Don't import `decorArt` statically from
RestaurantView.

### Numbers

- Chunks (raw / gzip, vs master): main `index` 193.7 → 197.5 kB (+3.7 / +1.7 gz); `RestaurantView` 36.5 → 38.4 kB
  (+2.0 / +0.8 gz); new lazy `decorArt` 18.8 kB (6.9 gz), `DecorateTab` 7.5 kB + 3.6 kB CSS. The eager `content` chunk
  grows +15.3 kB (+4.2 gz: the catalogue) and `sim-core` +6.2 kB (+2.3 gz).
- Tests: `__tests__/round10.decor.test.tsx` (11): catalogue, buy/refund, need-more, refresh, prestige hint, hover
  preview, scene-cache invalidation, every slot drawn + dust sheets, evening lines, style badge, lazy tab.
- Type audit: a `13b-planning-decorate` step (Sign slot, hovering the gold lettering, canvas measured).

## Round 10 — B (the staff room)

### Portraits (`components/Avatar.tsx`, `components/people.css`)
- `<Avatar person={staff} size={96} mood={staff.mood} />` or `<Avatar spec={playerAvatar(look, role)} … />`. SVG, viewBox 100: shoulders r 34 at (50, 103), head ≈ 24 at (50, 57) — the sprite's 0.64 head-to-body ratio; one warm outline `#3a2c22` at 4.4 (≈ 0.13 × body radius, as `sprites.ts`); light from the top-left (shoulder highlight, lower-right shade); rosy cheeks, dot eyes with a catch-light, a mouth that follows mood (grin ≥ 75, smile ≥ 50, flat ≥ 30, frown); toque / cap / bare head by role; the disc is the person's favourite colour. Decorative by default (the card names the person); `title` makes it `role="img"`. Clip ids come from `useId`.
- Sizes in use: 96 (person and candidate cards), 72 (score card), 64 (My shift), 52 (look picker), 36 (co-workers), 32 (evening), 30 (rota grid, StaffStrip). The rota's overlapping faces replace initials (fixes R7 "two people share KB").

### Staff room (`screens/planning/StaffTab.tsx`, `staffRoom.css`; lazy chunk 13.9 kB)
- Order: the hiring sheet (when open) → "Who's on this week" (mini portraits) → "Your team" (+ "Hire someone (3 looking for work)").
- Person card: portrait, name, role · wage/h, mood face + word + the evening's reason (▲/▼), trait chips, "Loves … / Hates …" chips, "Gets on with … / Clashes with …" (only among the current team), skill bars, rota, Training (one button per track for the role: name, three level dots, next fee; disabled with the reason — training today, the only one of their job on today, finished, no cash), Let go.
- Chips with tips use the Term pattern (focusable `.term` wrapper, `role="tooltip"` element, `placeTip` flip) with `.chip`; colours from tokens (success/danger/plum/warning washes).
- Hiring sheet: three candidates (the goal's role first), each with portrait, a "why me" quote bubble, traits, like/dislike, skill bars, "Asks £x/h · about £y a shift", Hire · fee (`HIRE { candidateId }`, `hireCheck` unchanged). Opens by itself with no staff or with a "Hire a …" goal; Close when you have a team. Old colleagues (career handover) appear under it with a quote.
- Evening "How the team feels": a level-up line (graduation icon, amber wash) per training level finished today; each moved mood shows its reason under the name.
- Start picker (career): "How you look" — six portraits in the job's clothes, a radiogroup of 60 px buttons; passed to `newCareer` as `look`.
- Icons added: `user`, `thumbsUp`, `thumbsDown`, `graduation`, `bolt` (`people` / `heart` existed).
- Type audit: new screen `11b-planning-hire-sheet`; 36 screens, 0 text < 13 px, normal and Bigger. R8 probe: unchanged counts on every screen at 1280/1024 × normal/large (the only diff is a toast caught mid-fade on the career watch screen, timing).

## Round 10 — review

- **One rule for a person's colours.** Skin and hair come from sim-core `avatarFor` (keyed by staff id) everywhere: staff-room portraits, the dining room (`RestaurantView.staffLook`) and the hands-on floor (colleagues and the sous chef are keyed by staff id, not first name). The career player's chosen look (`playerAvatar(career.look, role)`) now dresses their sprite on the hands-on floor (`SessionOptions.look`, `HandsOnShift look`) and in the dining room (`RenderOptions.playerLook`), as on My shift and the score card. Owner "Jump in" keeps the old fixed "you" colours.
- **Fitting night on the hands-on floor.** The fitters' tables (sim-core `closedTableIds`) are drawn under a dust sheet with no place settings, as the dining-room view does; the sim never seats them.
- **The sous chef on the hands-on floor** is the on-shift chef with the highest "Cover the pass" level (as the sim's `passCover`), so the name tag, the sprite and the covering cook are one person.
- **Planning tab row at 1024** (Menu, Staff, Stock, Restaurant, Decorate; + Empire/Stars on those paths): one row, every tab 48 px tall, 17 px labels, normal and Bigger text, no overflow — no scroller needed.
- **Busy evening order:** What happened today (new decor's first night and the fitters first, then the day's incidents) → What people said → How the team feels (level-ups first, then each mood reason). Goal toasts queue one at a time in the toast region; sampled over 6 s on three evenings, none overlapped the pinned dock.
- Type audit: 37 screens, 0 text < 13 px, 0 page errors, normal and Bigger.

## Round 11 — B (stop silent losing)

Red-team U3, U2, G2, U6, U4, U5 and the U12 items (mood sign, review on a bad night, "You's career"). Rules live in sim-core `bank.ts` (SIM-NOTES "Round 11 — B"); the UI only reads them.

### The bank (U3)
- **Header chip** (`components/Bank.tsx BankChip`, in the Cash stat under the trend): "⚠ Bank: 12 days left" while cash is under the overdraft line (`bankStatus`), amber, **red at ≤ 5** (`.bankchip--red`). Never on Cosy, never on the game-over screen.
- **Evening card** (`components/BankCards.tsx BankCard`, a 3.7 kB lazy chunk fetched only when one of its cards is due): from the first night below the line, across both columns under tonight's money. "The bank is worried: N days left", the cash, the line and how far off she is, then what to do, each with a one-tap action where one exists: *Raise prices 10%* (`SET_MENU_ITEM` × active dishes, applied tomorrow morning through the round-6 `onAct` path, toast "Done: prices are 10% higher."), *Buy cheaper stock* (→ Stock), *Fewer shifts* (→ Rota, when she has staff), and either *Borrow £X* (the starter loan, when the bank would lend) or "Don't buy anything new until you're back above the limit".
- **Morning banner** (`BankBanner`, `role="alert"`) on the last 3 days: "2 days left with the bank! Tonight your cash needs to be above −£13,680 (you have −£17,023)…".
- **Starter loan tip** (`StarterLoanTip`, labelled "Goal"): a staffless Normal/Hard owner who can't afford any chef sees "The bank will lend you a first wage · You need £67 more to hire a chef · Borrow £1,000" — in the evening (when the bank card isn't showing), on the morning notices (not on the Staff tab) and at the top of the hiring sheet.
- **Archive, don't delete.** `saveStore.isOver` is now always false; `isLost(game, meta)` (game over on any path but a running career) sets `SlotSummary.archived` (optional; `pickSummary` carries it to the index and the cloud header). Your games shows the slot greyed and dashed: "Lost — day 93", primary **Start over with the same restaurant** (App `restartSlot`: same seed, street, name and difficulty, in that slot) and a ghost **What happened** (opens it: the game-over screen). The title's Continue skips archived slots. The game-over screen says "It's kept in Your games as “Lost — day N”…" and its main button is the same "Start over with the same restaurant". There is no weekly checkpoint in the save, so no "Try again from last Monday".

### Never spend into a hole (U2, U6)
- `components/SpendGuard.tsx useSpendGuard(game)` → `{ guard(cost, what, run), dialog }`. A purchase that `spendCheck` calls risky (leaves under 3 days of running costs, or — with no chef — less than the cheapest chef needs) opens the round-7 `ConfirmDialog`: **"This leaves you with £630 — are you sure?"**, "Hand-painted sign costs £500. A normal day costs about £365 to run (rent, wages, bills and stock), so that's less than three days of it…", *Keep my money* (focused) / *Yes, buy it*. Used by decor buy and refresh, Buy table, training tracks, and a Stock tab order bigger than tomorrow's shortfall. The evening Restock button and hiring are not guarded (they're how she gets out).
- Decorate's live caption tells the truth: after a buy it reads "Bought Herringbone parquet — the fitters come tomorrow. You have £9,680 left." (was "Trying out … — not bought yet" while the cash dropped).
- A disabled **Hire** says why as text under the card ("Needs £1,213 in the bank (you have £1,130)", danger colour, `.candidate__needs`); the `title` is gone. Buy table says "Needs £X more".
- "Hire →" prompts (evening covered-the-kitchen card, the tiredness note) and the dock's "Hire a chef" read **"Save £68 to hire a chef"** when nobody in today's pool is affordable (`hirePromptText` / `sim.ts hireShortfall`).
- Evening table tip: greyed (`.tip--off`) with "Can't afford" and a line saying why when a table would leave under 3 days of running costs. Morning post: a choice whose cash cost she can't pay is disabled, faded, "· Can't afford", focus goes to the first open choice; if every choice costs money none is disabled.

### Smaller fixes
- **U4:** the app reducer drops a toast left over from before a phase change (service → evening, evening → morning); one raised by the change itself (a goal at END_DAY) stays. The incident toast at 4× says "— choose what to do on its card." (no "right-hand panel").
- **U5:** the dish list shows no Star/Dog/… pill until a dish has 7 days of sales (`quadrants.ts QUADRANT_MIN_DAYS`, `judged`); until then a short line "New: judged after 7 days of sales". With a label, its short advice is visible text under the name ("Think about taking it off", 13 px `.dish__hint`), no `title`. The expert matrix is unchanged (positions are data).
- **U12:** the evening's mood reason shows only when its sign matches tonight's change (the sim now picks a matching reason too); reviews on a rough night come from the "rough" pool; a blank career name makes the slot "Your career".

### Numbers
- Main JS `index` 196,315 → 201,144 B (**+4,829 B**, budget 6 kB); main CSS +1,157 B; new lazy `BankCards` 3.7 kB; `StaffTab` +0.3 kB, `DecorateTab` +0.35 kB, `SlotPicker` +0.5 kB; the eager `sim-core` chunk 129,965 → 133,232 B (+3.3 kB: bank.ts, the loan, the starter chef).
- Type audit: 38 screens (new `32a-lost-slot`; `32-game-over` is reached through Your games → What happened), 0 text runs < 13 px, 0 page errors, normal and Bigger.
- Tests: `__tests__/round11.losing.test.tsx` (19); `round7.dayLoop` (button name), `starsReview` (Needs £X as text) and `round9.saves` (archived, not removed) updated.
- Playtest (built dist, 1024 × 768 touch, Playwright): the red-team's s7 Hard decor spree now buys floor/walls/lights/seats/tables and is asked at the sign ("This leaves you with £630 — are you sure?"), keeping £1,130 — enough for a chef; the no-hire child's day-31 morning shows "Save £68 to hire a chef" and the loan tip, Borrow → £1,837 → hires a chef; day 81 shows "Bank: 13 days left" and, after service, the bank card; day 92 the last-days banner; the loss is kept as "Lost — day 93" and Start over opens day 1 of the same restaurant. 0 page errors.
## Round 11 — D (tablet and child fit)

Red-team U1, U7–U11 and D's U12 items. No sim behaviour changed; content changes are words only (CONTENT-NOTES
"Round 11 — D"). Tests: `game/src/__tests__/round11.fit.test.tsx`, `content/test/round11.words.test.ts`.

### iPad portrait (U1)

- **One breakpoint**, `lib/layout.ts NARROW_QUERY` = `(max-width: 1023px)`, used by the R11-D block at the end of
  theme.css and by `useNarrow()`. `body` loses its 1024 px floor there (it still applies ≥ 1024).
- **Header**: name/date and the save · difficulty · settings buttons on row one; cash, reputation, loan on row two.
- **Planning**: the tab row scrolls sideways (no scrollbar) with an edge fade only on the side that has more tabs
  (`Tabs.tsx markTabEdges` sets `data-more-left/right`); the picked tab scrolls into view. Goals sit above the panel,
  folded to one line (`GoalsCard collapsible`) after the first run. The action dock stays pinned at the bottom: the hint
  pills in one sideways-scrolling line, the primary on the row below. Toasts sit above the taller dock.
- **Service**: the floor on top (≥ 300 px, 44 % of the height), the side panel below with its own scroll. Hands-on:
  the shift bar wraps (the clock track on its own row). Evening: one column.
- Checked on the built game at 768×1024 with touch: no sideways scroll (scrollWidth 768) on title, all five planning
  tabs, service, hands-on, evening; "Open for service" on screen on every tab; 0 targets < 44 px; 0 text < 13 px.

### Plain words (U7)

`86` → **Take off tonight** (Service list header is a `<Term id="eightySix" inline>`; buttons "Take off" / "Off
tonight"); "Comp this table" → **Make their meal free** / "On the house ✓"; HQ → **head office** in every sentence
(the Empire strip keeps an `HQ` chip, tipped); "Royalty" contract row → **Share of their takings**; board "Royalties"
→ "A share of franchise shops' takings"; "Franchisee mood" → "Shop owners' mood"; satellite → **sister restaurant**
(StarsMap, StarsTab "The group"); "VAT to the taxman" → "Tax on sales, to the tax office"; tronc → "shared tips"
(career payslip); footfall on the lease screen is an inline tip on "People walking past". Career rung titles keep
commis / chef de partie / sous chef through `RungName` (Term.tsx), which tips them ("Apprentice chef", "Section chef",
"Second chef"). New glossary ids: `commis`, `chefDePartie`, `sousChef`, `satellite`. Rule for later rounds: a trade word
on screen is either gone or inside a `Term`; the key-screen test strips `.term__tip`/`.term__real` and fails on the rest.

### "No grown-up drinks" (U8)

Settings sheet switch, **on by default** (`Settings.noGrownUpDrinks`, stored and synced with the other preferences).
`sim.ts syncSoftDrinks()` applies content's `applySoftDrinks` at load and on change; the menu, stock list, reviews and
the Stars glasses read the soft names at once. Ids and numbers are identical (test: a week with the drinks on the menu
gives the same cash, RNG state and history with the setting on or off).

### Keyboard (U9)

- `Term` (and the staff-room trait chips) are **`tabIndex=-1`**: still focused by a tap or click (tip shows), out of
  the Tab order. Day-1 Menu (1280 px, starter menu) goes from 156 tab stops to 107 (the 71 terms are gone); "Open for service" is Tab, Enter from the top (was 70 Tabs).
- **"?"** anywhere (not in a text field, not under another sheet) opens **What the words mean** (`WordsSheet.tsx`, the
  dialog is a lazy chunk): every `.term` on screen with its tip, read from the DOM when opened.
- Two **skip links** are the first Tab stops in a game: "Skip to main action" (`App.focusMainAction`: the screen's
  enabled `.btn--xl`, service's `[data-main-action]`, else the first `.hint--link` that says what to do instead) and
  "What the words mean (?)". They show on focus only.

### Pacing (U10)

- Owner service has **Skip to evening** (`data-main-action`, under the speed deck): the reducer's `skipShift` runs the
  remaining ticks at once. For an owner it is exactly the ticks watching would run (problems left unanswered time out
  the same way); the test compares the serialised end state with ticking one at a time.
- **Remembered speed**: a speed picked on the deck (or 1/2/4 keys) is saved as Settings › Service starts at
  (`speedPicked`). Until a speed is picked, **Cosy starts every service at 4×** (`startSpeed`).
- "How do I win?" now says the honest length: 365 game days, about a minute a day at 4× or with Skip, so the fork comes
  after about 3–6 hours of play. (The explainer and the fork card are now lazy chunks.)
- **Minutes to day 30** (a child's planning + evening ≈ 45 s a day, red-team timing; service 60 s at 1×, 15 s at 4×,
  ≈ 1 s skipped): **before** 30 × (60 + 45) s ≈ **52 min**; **after**, Cosy at 4× ≈ **30 min**, with Skip to evening
  ≈ **23 min**. Day 365: before ≈ 10.6 h at 1× (1.8 h best case); after ≈ 6 h at 4×, ≈ 4.7 h skipping.

### Reload mid-shift (U11)

- The autosave key (`useSaves.autosaveKey`) adds the sim-hour and the hands-on role during service: a save every hour
  of service and when a hands-on shift starts or stops.
- The envelope stores `meta.handsOnResume` (`{ role, jumpIn }`) instead of the live session. On load the reducer drops
  the sim's hands-on hold (as before); `resumeHandsOn` then re-runs `handsOnStart` — a fresh session at the saved clock, like Jump in —
  with the toast "Back on your shift from 13:05 — the game saves every hour of service." `load` itself still drops the live session (the round-4/5 contract and its tests); App dispatches `resumeHandsOn` right after it. So a reload costs at most the
  part of an hour since the last save, and lands in hands-on play, not the watch view.

### Small things (U12, S12)

- "Click a table" → **Tap** on a coarse pointer (`useCoarsePointer`, canvas label and the manager's card).
- Stock: the order sheet lists only what the menu uses (plus anything on hand, coming or in the basket); **Show
  everything (N more)** opens the rest. Day 1 is ~20 rows, not 100.
- **One pounds formatter**: `formatPence` / `formatPounds` live in sim-core `money.ts` (pure); the game's
  `lib/format.ts` re-exports them; sim-core (advice, commands, incidents, forecast, goals), sim-empire (engine, board,
  unit economics), sim-stars, sim-career, handson (score, toasts), Empire/Board screens, the staff room, map tips and
  the dining-room floaties all use it. One minus sign: "−£12" (was "-£12" in the evening tips and "£-12" in Empire logs).
  `formatPence(p, { trim: true })` gives "£12" / "£12.50" (incident and command lines). Headless console tables keep
  their own padding formatters.
- **Playtest switches**: `?autopilot=` and `?perf=` only work in a dev build or with `localStorage["full-plate:dev"] =
  "1"` (`lib/perfMeter.ts devSwitches`). Playwright playtests set the flag before loading (the type audit does).
  The audit also takes `FP_AUDIT_VIEWPORT=1024x768` / `768x1024` (touch below 1024) and sets `speedPicked` so Cosy saves
  keep its speed.

### Checks (built dist, `vite preview`)

- **Type audit** (37 screens): 0 text runs < 13 px, 0 page errors at 1280×800, 1024×768 and 768×1024 (touch), normal
  and Bigger text at 1024 and 768. Two audit fixes: the "repaint the canvas layers" nudge now changes the height, not
  the width (1023 px crossed the portrait breakpoint and measured a transient 8.3 px layout; a width change also leaves
  layers one blit off scale), and the title's shopfront stacks above the buttons when narrow (its sign text was 10.9 px).
- **R7 probe at 768×1024** (touch, normal + Bigger): no sideways scroll on any screen after stacking the Stars tab's two
  columns (Bigger text pushed one 39 px past the edge); 0 targets < 44 px (the one hit is the start picker's visually
  hidden radio input), 0 text < 13 px, 0 term tips widening the page. "Covered" hits are content scrolled under the
  pinned dock, tabs scrolled under the edge fade, and Empire map pins under the header — all by design. Contrast hits are
  toasts caught mid-fade and the ★ glyph (as at 1024).
- Playtest screenshots (768×1024 touch, 1024×768 touch, 1280×800): every planning tab, service, hands-on, evening,
  the words sheet, the skip link; keyboard at 1280: Tab → "Skip to main action", Enter → focus on "Open for service";
  in service the same skip link lands on "Skip to evening", which reaches the evening in ≈ 0.3 s.
- Main JS 195.85 → 195.49 kB (−0.4 kB): the words dialog, the fork card and "How do I win?" are lazy now.
## Round 11 — E (pipeline)

Details and numbers: docs/PIPELINE.md. What UI work needs to know:

- **The probe and the audit are in the repo** (`scripts/probe.mjs`, `scripts/type-audit.mjs`, shared walk in
  `scripts/lib/harness.mjs`) and fail above `scripts/probe-baseline.json`. A new screen goes into `walkScreens`; when
  your change lowers a count, run with `-- --update-baseline` and commit the new baseline with it.
- The probe counts glossary `.term`s, disabled controls, switches and handler-only elements as tap targets, at
  1280×800, 1024×768 and 768×1024 with touch. Master's honest count: 283–291 targets under 44 px per run, every one a
  Term; all 38 screens scroll sideways by 256 px upright.
- **Settings ends with the font credit** (`.sheet__about`, "Font licence" → `fonts-licence/OFL.txt`). Keep it last.
- `canvas/RestaurantView.ts` is split (layout, frame, people, paint, scene, interaction); its exports are unchanged.


## Round 11b — age 14

Rounds 5–11 wrote for a player of about 10; the owner's daughter is 14 and the brief says 12+. Round 11's real fixes
(portrait, keyboard, skip links, pacing, resume, the bank, saves) stay. Tests: `round11b.teen.test.tsx` (7), the
re-targeted `round11.fit` / `round11.review` word checks.

### Trade words back, each a tipped term

The screen says the real word; the tip says what it means. Rule for later rounds (replaces D's): **every trade word on
screen is a glossary term** — the key-screen test removes every `.term` and fails on any trade word left, and every
term must carry its tip. The "?" words sheet and the skip links are unchanged; terms stay `tabIndex=-1`.

| R11-D plain words | Round 11b on screen (all `<Term>`) | Where |
| --- | --- | --- |
| Take off tonight / Take off / Off tonight | **86** a dish for the rest of today / **86** / **86'd** | Service list header and buttons (buttons keep the aria name "86 Margherita (take it off for today)") |
| Make their meal free / On the house ✓ | **Comp** this table / **Comped** ✓ | Service manager's card |
| head office (every sentence) | **HQ** | Empire tab (Money, sinking card, minutes, Blockable reasons), strip, Evening, board meeting, EmpireEnd, world map legend / city line |
| A share of their takings / their share of takings / A share of franchise shops' takings | **Royalty** / **Royalties** from franchise shops | contract row, board rows |
| Shop owners' mood (strip) | **Franchisee mood**, **Franchisee association** | status strip |
| sister restaurant(s) | **satellite(s)** | Stars map, Stars tab |
| Tax on sales, to the tax office | **VAT** to the taxman | Evening sums |
| shared tips, by law / none on shared tips | **tronc**, shared by law / none on **tronc** | career payslip |
| People walking past | **Footfall** | lease screen |
| Running head office | Running **HQ** | board rows |

Kept from D: commis / chef de partie / sous chef through `RungName`; "Golden Plate" (not Michelin) and every other U12
fix. The map's hover tip says "Your head office (HQ) is here" in words (a term can't be tapped inside a tooltip).

- **`components/TermText.tsx`** wraps the trade words in strings the sims and content write: Service's log, the
  Evening's news / incidents / reviews, event cards (title, body, choices), incident cards, toasts, the Empire log,
  board question / options / worry / skip line, Stars hints / log / rumours, career notes and offers, the win journey.
  Words: 86'd, royalty holiday, royalty/royalties, franchisee(s), HQ, satellite(s), wholesaler(s), VAT, HMRC,
  call-out fee, sommelier(s), tronc, footfall, comp/comped. Case-sensitive where a lower-case word means something
  else (a vat of stock); "86 guests", "company", "HQs" are left alone.
- **Terms inside buttons** (`<Term inButton>`): a span with no tabindex (nothing focusable inside a button) and an
  aria-hidden tip, so the button's name stays its label. A tap on the word shows its tip (`data-open`, closes after 4 s)
  and does not press the button; a tap anywhere else does. `inButton="passive"` for a button whose whole label is the
  word (Service's 86): hover shows the tip, a tap presses, the list header explains it.
- **Underline once.** An inline term has its dotted underline the first time that word appears in a session (and until
  it is tapped); later copies are plain text, still tappable, still tipped (`term--quiet`). Settings › **Underline words
  I can tap** › First time (default) / Always. Day-1 Menu (the probe's planning save, 1280×800): **71 underlined → 1**
  (71 terms, 70 of them "margin"); every one still has its tip.
- New glossary entries: `comp`, `hq`, `franchisee`, `wholesaler`, `vat`, `hmrc`, `callOutFee`, `sommelier`;
  `feeHoliday`'s word is now "royalty holiday"; `eightySix` says "for the rest of the day".

### Defaults

- **Real drinks.** Settings › **Hide alcoholic drinks** (was "No grown-up drinks"; the field is still
  `noGrownUpDrinks` so stored prefs load) is **off** by default. A stored `true`/`false` is kept; prefs saved by R11-D
  after any other change carry `true` (it was the default then), so those players keep soft drinks until they flip it.
  The audit/probe boot without it, so they walk the real-drinks view. Flipping it re-words the planning screen at once
  (`useDrinksView()` in Planning's and MenuTab's memo keys; before, the menu kept "Pint of lager" until a tab change).
- **Normal** is the start picker's and the lease screen's default; Cosy keeps its 4× start. A Normal game starts each
  service at 1× until a speed is picked. "How do I win?" now adds "nearer ten if you watch every service at 1×".
- **Goals card** goes quiet from day 8 or once five goals are done (`lib/goals goalsQuiet`): no spotlight, no flash on a
  finished goal; "Show me" stays. Day 1 unchanged.

### Tone (light touch)

UI: "Oops! Something went wrong." → "Something went wrong."; career headline "Shift done — keep practising!" →
"Shift done. Room to improve."; staff tip "Put them on the same shifts!" → "."; sim lines "…hire some help!" →
"Time to hire some help.", "Never mind!" → "It happens.", "Hire a chef!" → "Now hire a chef."; goal titles/hints lose
their "!". Content voices: CONTENT-NOTES "Round 11b". Left alone on purpose: the bank and warning cards (U3/U6: clear,
not childish), "What a night!", "Let's cook!", promotion/win exclamations (earned), "a little" as an adverb.

### Checks (built dist)

- Main JS 194.92 → **199.18 kB** (budget 200; TermText, the term changes and the glossary). The next shell feature must
  move something out first.
- Type audit normal and Bigger: 117 screens each, 0 text < 13 px, 0 errors. Probe: terms (all still `.term`) 288 → 384
  at 1280, 312 → 396 at 1024, 288 → 365 at 768 (Bigger 275 → 370, 311 → 395, 287 → 364); non-term targets 0; 0 overflow;
  baseline re-set. `termCheck` skips a term inside a closed `<details>` (the Evening's VAT row).
- Playtest 1024×768 touch (shots `scratchpad/shots/r11b/`): Normal pre-picked; lease "Footfall" tap → tip; day 1 menu
  shows Pint of lager / Glass of house wine; Service "86" header tap → tip, 8 "86" buttons; Skip to evening; day 2;
  Settings drinks switch off; flipped → "Tall fizzy lemonade" on the menu and in the larder line at once; 0 errors.

## Round 12 — D: phone layout and bundle relief

Full audit, before/after per screen and the "not fixable in CSS" list with estimates: `docs/PHONE-AUDIT.md`.
Tests: `round12.bundle.test.tsx` (2), `round12.phone.test.tsx` (6).

### Bundle relief (main chunk 199.2 → 173.9 kB)

- **Settings sheet body** → `components/SettingsBody.tsx` (5.1 kB chunk). `Settings.tsx` keeps the header gear, the
  open flag and the "Save to a file" note; it warms the chunk on idle, hover and focus, and once loaded renders it
  synchronously (no Suspense round trip; the tests call `loadSettingsBody()` once). **New Settings rows go in
  SettingsBody.tsx** (before `.sheet__game`), not Settings.tsx.
- **The owner's Evening** → its own chunk (`Evening`, 22.9 kB), `React.lazy` in App.tsx inside the existing Suspense,
  fetched as soon as a day's planning or service is on screen. Evening.tsx itself is unchanged.
- Evening's bank/decor rows were not needed: the two moves gave 26 kB of headroom.

### Phone layout (`src/phone.css`)

Loaded always (main.tsx after theme.css). Two blocks only, the same strings as `lib/layout.ts`:
`PHONE_QUERY` `(max-width: 480px)` and `PHONE_LANDSCAPE_QUERY` `(max-height: 500px) and (orientation: landscape)`.
Every selector starts with `html ` so a lazy chunk's CSS (staffRoom.css, career.css, map.css…) can't beat it by load
order; a test fails if a rule sits outside the two blocks or loses the prefix. No screen's JSX changed.

- Upright: page scrolls as one (header scrolls away; `.screen--fixed` service keeps its frame); compact header (name +
  buttons, date, cash | loan, both bars on one row); planning tabs as a **bottom tab bar** with the dock on top of it
  (`--tabbar-h` 62 px); one column for start picker, lease, districts, staff room, floor plan, career shift; KPI tiles
  two a row; rows of buttons wrap; steppers keep 44 px; the larder table scrolls in its own box; dialogs are bottom
  sheets, Settings and wide dialogs full screen, raised above dock and tab bar (`.status-wrap:has(.modal-back)`).
- Sideways: header back on one row (per-day/sub lines hidden), service floor + panel side by side, the dock on one
  row, hands-on gets the header's height (the header is hidden during a hands-on shift sideways; Pause/Skip stay in
  the shift bar).
- `theme.css`: `body { min-width: 1024px }` deleted (the only theme.css change).

### Hands-on on an upright phone

`components/RotateCard.tsx`, mounted by App.tsx during a hands-on shift: "Turn your phone sideways" + "Play it
upright anyway". It is an `aria-modal` dialog, which HandsOnShift already treats as "a sheet is open" (lib/modal.ts),
so the shift's clock holds while it shows. No motion, no sound. HandsOnShift.tsx is unchanged.

### Probe

`scripts/lib/harness.mjs`: `parseViewports` ("390x844m" = phone), `contextFor` (iPhone 14 flags: isMobile, hasTouch,
3×, Mobile Safari UA, full-screen viewport), `FP_WALK_DEBUG=1` prints a failed step's whole Playwright call log, and
the career walk measures the turn card ("62r-turn-sideways", upright phone only) before carrying on upright. The probe's
default list adds `390x844m,844x390m`; the type audit accepts the same spelling (its default list is unchanged).

### Left out

The service panel's collapse toggle and a header "⋯" sheet (both need new buttons in A's/shared TSX; the compact
scroll-away header does the job for now); a phone menu matrix; canvas density on the floor and in the kitchen; touch
pan/pinch on the maps. Estimates in PHONE-AUDIT.md.

## Round 12 — A: juice, animation and a soundtrack

The watching part of the day moves now, in a Two Point / Dave the Diver register: small, quick, dry. All cosmetic —
nothing reads into or changes the sim (headless balance unchanged), nothing is in GameState or the save.

### On screen

**Service floor** (`canvas/juice.ts`, wired in `canvas/RestaurantView.ts`; the RestaurantView chunk is lazy):
- Busy pans sizzle (hot specks) and steam; food waiting on the pass steams under the heat lamps (more while the rest
  of the ticket is still cooking).
- A server carrying food from the pass carries the party's plates — one in hand, up to two more up the arm.
- **Paid beat**: when a party settles, a gold coin rises off its table and turns as it fades (400 ms); the "+£" note
  follows 250 ms later.
- **Five-star glow**: a party that paid with a 5 leaves a warm gold ring on its table that swells a little and fades (1.8 s).
- **The queue shuffles**: when the line moves up, people step up front to back, ~140 ms apart (÷ speed), instead of the
  whole line sliding at once.
- **Idle staff**: everyone standing still breathes (under a pixel), and a server waiting at the pass or a chef with
  nothing on looks about every couple of seconds. The existing walk interpolation is unchanged.

**Service panel** (`screens/Service.tsx`):
- "What's happening" lines slide in from the left (220 ms). Lines are now keyed by day/tick/order-in-that-tick, so when
  the log trims its oldest line nothing else re-mounts (before, every line re-animated once the log was full).
- The Served tile counts up; Takings already did (R7).
- **Rush**: 3+ parties queueing or 5+ tickets on the rail (one per party, as the pass draws them) (ends below 2 and 4, so it doesn't flicker). The header band warms
  (an inset tomato wash, 400 ms transition), and a worded "Rush on" chip appears by
  the weekday (so it isn't colour alone). The music speeds up and adds a hat line. No pulsing.
- Sounds: the pass bell when a plate is up (at most one every 0.7 s), the till when a table pays, a soft rising
  three-note for a five-star table, two falling notes when you 86 a dish, a rising/falling pair as a rush starts/ends.

**Evening** (`screens/Evening.tsx`, now its own lazy chunk — see Bundle):
- Tonight's money counted up already (R7, 650 ms); covers and the average score now count up too (600 ms), and every
  star row on the screen fills one star after another (90 ms apart).
- **"Best night so far"**: a new line under the big figure when tonight made money and beat every earlier night (at
  least two of them). Its one flourish: a single light sweep across the pill and a small nod of the trophy. Once.
- **Day-over transitions**: each screen fades in over 180 ms (`.screen > *`), so planning → service → evening reads as
  a cross-fade on the cream page rather than a cut.

**Soundtrack** (`lib/music.ts`, lazy, 6.8 kB): three looping 16-bar pieces, all synthesised (oscillators + one noise
buffer; no audio files, no licensed music): planning (calm, F major, 84 bpm, keys arpeggio), service (brisk, A minor,
112 bpm, bass + off-beat stabs + kick/backbeat; a rush eases it to 124 bpm with sixteenth hats and an extra kick),
evening (warm, E-flat, 72 bpm, held chords). The title plays the planning piece. The Music decor item picks the
instrument palette, so decorating is audible: Quiet room = clean keys, straight; Kitchen radio = tinny (band-passed)
square waves; Jazz speakers = soft detuned keys, swing, brushes; Jukebox = organ, the hardest swing, full kit; Grand
piano = plucked keys, no drums. The tune is a fixed-seed walk over chord tones (the same every loop).

### Settings (rows added at the end of the list, each marked `{/* R12-A */}`)
- **Animations** switch (on by default). Off sets `data-motion="off"` on `<html>`; with it — or the OS's
  prefers-reduced-motion — every count-up is instant (`lib/motion.tsx` `motionOk()`, shared by MoneyText), CSS
  animations and transitions are off app-wide, and the floor draws its still frames (no steam, no coin, no shuffle
  delay, no breathing; the five-star ring shows still). Music still plays.
- **Music** and **Sound effects** volume sliders (`components/VolumeSlider.tsx`): native range inputs, 44 px tall,
  arrow keys / Page Up/Down / Home / End, `aria-valuetext` "40%" / "Off". Defaults 40 % and 80 %. The existing **Sound**
  switch is the master: off silences both. Releasing the Sound effects slider plays the bell as a sample.
- Stored in the same settings record (`lib/settings.ts`: `animations`, `musicVolume`, `sfxVolume`); old stored
  settings load with the defaults; volumes are clamped to 0..1.

### How the audio is wired
`lib/sfx.ts` (main chunk, small) is the front door: `playSfx(kind)`, `setSoundtrack(scene, palette)` (App, from the
phase and `game.decor.slots.music`), `setRush(on)` (Service). The AudioContext is created on the first pointerdown /
keydown (autoplay rules; resumed on later gestures) and only then is `music.ts` imported. Where Web Audio is missing
every call is a no-op and nothing throws. At music volume 0 (or Sound off) the bus ramps to exactly 0 and the
scheduler stops, so nothing is scheduled. Playtest read-out: `window.__fpMusic()` with the dev switch
(`full-plate:dev`), giving scene, palette, bpm, rush, running, notes scheduled and the bus gain.

### Bundle
The main chunk was 199.2 kB of 200 before this round; this work would have taken it to 203.2. The Evening screen is now
a lazy chunk (`App.tsx`: `lazy(() => import("./screens/Evening"))`, prefetched as soon as service starts), so the
main chunk is **180.2 kB**; Evening is 23.3 kB, music 6.8 kB.

### Left out, and why
- No confetti, no screen shake, no pulsing rush (brief, and the audience is 14).
- No per-dish plate art when carrying (plates use three fixed food colours, as on the tables).
- Music has no separate title piece (the planning piece plays on the title) and no crossfade between pieces — the old
  piece stops and the new one starts on its first bar with a 0.6 s fade-in.
- The hands-on canvas (HandsOnShift) is unchanged: its juice is its own.

### Numbers and checks (R12-A)
- Tests: workspace 1,241 → **1,259** (game 535 → 553: +18 in `round12.juice.test.tsx`; `r7shell` updated for the three
  new settings fields, nothing deleted). Headless balance (200 seeds × 365 days, normal) typical / cheap / nohire **90.0 / 68.0 / 0.0** —
  no sim file changed.
- Chunks: main `index` 199.2 → **180.2 kB** (Evening lazy); Evening 23.3, music 6.8, RestaurantView 38.6 → 41.5 kB;
  main CSS 135.7 → 139.3 kB.
- Floor cost: canvas calls per frame on a busy lunchtime at 4× (stubbed context, 300 frames) 751 → 792 (+5 %). The
  R8.6 Playwright method (4× CPU throttle, 5 s of rAF intervals at 4×) was run base/after on this machine but the
  machine was saturated by parallel builds (load 17–60): both builds dropped most frames (avg 35–150 ms) and the
  run-to-run spread swamped any difference. Re-measure on a quiet machine before trusting either.
- Type audit normal / large: 0 runs under 13 px, 0 errors. Probe: within noise of the baseline — the only rises were
  the live 4× service screen (whether an incident card has scrolled the side panel when the speed deck is measured),
  and the base build on the same machine shows the same rise (1280 large covered 12 vs baseline 8); not re-baselined.
- Playtest (built dist, 1024×768 touch, `scratchpad/shots/r12/A/`): new game → starter menu → day 1 and day 2 service
  at 2×/4× → evenings; paid coin caught on the floor (`21`–`24`), rush tint (`04`, `08`), evening count-up mid-way
  (`06`: £139 of £151), Settings rows (`11`), Animations off + Music 0 (`12`): `__fpMusic()` gain 0, scheduler stopped,
  notes 839 → 839 over 1.5 s; with Animations off the evening figure is final 60 ms in and `document.getAnimations()`
  is empty. 0 page errors.
- Pre-existing, not changed: the header's Settings sheet sits under the Evening's pinned action dock (header z 5,
  dock z 6). Raising the header fixes it but moves the probe's covered counts, so it's left for a layout pass.

## Round 12 — B: brand kit and postcard

The restaurant is visibly hers: a logo, house colours, lettering, a staff uniform and a menu style, all picked in one
sheet and then worn everywhere; and a postcard of any night, saved as a PNG. Game-side only — the sim never sees it.

### On screen

- **Restaurant tab › Your brand** (a full-width card under the dining room): the logo, the name in the brand's lettering,
  a line naming the parts ("Shield · Chilli · Chalkboard menu · staff in waistcoats"), the shopfront picture in the house
  colours with the logo on the corner, and **Edit brand** / **Postcard**. A brand nobody has edited says "Made from your
  restaurant's name — make it yours".
- **Brand kit** (the editor sheet, wide dialog that scrolls inside the viewport, its buttons pinned at the bottom): a sticky
  live preview on the left (logo + wordmark, the shopfront, the menu header in the chosen style, four staff portraits in
  the uniform — her own staff where she has them) and the choices on the right, each a radiogroup of ≥ 44 px buttons:
  - **Logo shape** (8): circle, shield, rosette, plate, tile, ribbon, hexagon, arch — each button draws the real logo.
  - **Picture** (14): knife and fork, chef's hat, flame, leaf, star, fish, coffee cup, chilli, noodle bowl, glass, whisk,
    pizza slice, cupcake, loaf. All drawn for this round as path data in `lib/brand.ts` (no outside art, no brand marks).
  - **Lettering** (4, the two bundled families only): Rounded (Fredoka 600), Strong (Nunito 800), Sign caps (Nunito 800,
    capitals, tracked), Slanted (Nunito 700 italic).
  - **House colour** and **Accent colour**: 18 curated swatches each plus **Or any colour** (a hex field; a bad code gets a
    one-line hint and changes nothing).
  - **Uniform**: Apron, T-shirt, Shirt, Waistcoat, and a colour (swatches + hex).
  - **Menu and sign style**: Classic, Modern, Chalkboard.
  - **Randomise** (a fresh decent brand from the game's seed and the click count: same clicks, same result), Cancel,
    **Save brand**.
- **Where the brand shows**: the header (a logo chip before the name, the name in the lettering; the awning stripe over
  the header in the two house colours), the Menu tab's "Today's menu" header in the menu style (classic: double rules;
  modern: a house-colour band; chalkboard: a board in a wooden frame), the Evening's header (a house-colour rule and the
  logo), the floor canvas (staff in uniform, the shop's awning in the house colours), the Staff tab's cards (portraits in
  uniform), the Empire strip (logo before the brand name: every shop flies it), the Stars guide envelope (the group logo
  on its banner), Your games (each game's logo; greyed when lost), the win picture (logo and house-colour stripe).
- **Postcard** (Evening header, and the brand card): a sheet with a **Wide** (1200×630) / **Tall** (1080×1350) switch,
  a preview, and **Save postcard**. The card: logo, name in the lettering, district · day · date, the room as the floor
  canvas draws it (staff in uniform), a headline, three numbers (guests fed, takings, rating — or tables / seats / dishes
  before the first night), the night's best review with its stars, and "Full Plate" small. Three layouts follow the menu
  style. It says under the preview: "Just the restaurant: its name, logo, room and the day's numbers. Nothing about you."
  No player name, no career name, no account anything.

### Rules

- **Contrast.** Brand colours are only ever fills, borders and stripes. Text on them is `--on-brand-*`: cream or ink,
  whichever reads better, or pure white/black if neither reaches 4.5:1 — the better of those is ≥ 4.58:1 for every colour,
  so any hex she types keeps the audit at zero (a test sweeps the palette and a 16×16×6 grid of hexes). The logo's motif
  falls back to the readable text colour if the accent nearly vanishes on the shape (< 1.6:1).
- **Default brand.** `defaultBrand(name)` hashes the name into every part; a word in the name picks the motif (Noodle →
  bowl, Fish/Chips → fish, Café/Coffee → cup, Pizza, Grill → flame, Bakery → loaf…). So every existing restaurant —
  all 29 corpus saves — looks branded on first load, no sheet. An Empire's default comes from the Empire brand's name so
  every shop matches (a game that never edited its brand gets a new default look at the fork, when she names the brand).
- **Career.** An employee wears the employer's default brand, read-only (stored codes are ignored until the handover);
  the brand card, if reached, says "This is X's brand. You can design your own once you run the place." After "Open my
  own place" the kit is hers.
- No new motion, no sound: nothing to switch. The sheet's buttons drop their transitions under reduced motion.

## Round 12 — F: Invent a dish

Name a dish, pick its course, plate and ingredients, set the price, and watch it sell in the real economy. Tests:
`round12.invent.test.tsx` (8, game), `content/test/customDish.test.ts` (16) and `customDish.fair.test.ts` (1).

### On screen

- **Menu tab › "Your cookbook"** (between today's menu and the recipe book): an **Invent a dish** button (chef's hat
  icon) and, once she has invented something, a strip of cards — plate emoji, name, course, the day it was invented,
  its suggested price, **plates sold all time**, and "On the menu" / "Resting" or an **Add to menu** button. Hidden in
  a career (the employer's menu isn't hers) until the handover; the button goes at 12 recipes.
- **The invent sheet** (a wide Dialog, scrolls inside with a sticky footer at 768 px tall): name (32 characters, live
  count; cleaned like a restaurant name), course (Starter / Main / Dessert / Drink as a segmented control), plate (20
  food emoji as 44 px toggles, each with a name for screen readers), ingredients (2–5 from the real list via a native
  select, each with a quantity stepper in quarters from ¼ to 3, its unit and per-plate cost, and a remove button).
  The right column updates as she goes: a plate preview with the cuisine it "reads as" and a vegetarian note;
  **ingredients cost**, **suggested price**, **skill needed** (with her best chef's skill beside it, and a warning when
  it's above), **prep time** in minutes; the **sell guess** — "Likely a favourite" / "Should sell steadily" / "A slow
  seller" / "A hard sell" with one line saying why (price, a thin plate, or who on this street likes it); and **your
  price** with the margin (a `<Term id="margin">`) and a note when it's over the going rate. Footer: Cancel and
  **Put it on the menu** (or **Save to cookbook** when the menu is full), disabled with the reason until there's a
  name and two ingredients.
- **Menu rows** show the chosen plate emoji instead of the course icon for an invented dish; everything else (price
  stepper, margin, Rest, ✕, the matrix, the stock forecast, the evening's tips) treats it like any dish.
- **Evening › What people said**: the first night an invented dish sells, one extra word-of-mouth review at the top
  names it ("Took a chance on the Midnight mushroom risotto. The chance paid off, which is more than I can say for my
  bus fare."), stars from that night's plate quality. Display only — the sim's reviews are untouched.

### Where the code lives

| File | What |
| --- | --- |
| `lib/brandCode.ts` | The `Brand` type, the option lists, the save code `1.<shape>.<motif>.<letter>.<primary>.<accent>.<uniform>.<uniformColour>.<menu>` (`encodeBrand` / `parseBrand` / `BRAND_RE`), `uniformPatch` + `dress`. No React/DOM/CSS: the save check and the canvas import it. |
| `lib/brand.ts` (+ `brand.css`) | Palette, names, contrast (`onColour`), `defaultBrand`, `resolveBrand`, `randomBrand`, `logoSvg` / `logoDataUrl`, `lettering`, `brandVars`, `applyBrand` (CSS variables + `data-brand` / `data-menu-style` on `<html>` + the canvas uniform), `useBrand`, `avatarUniform`. Lazy chunk. `brand.css` holds every page tint, keyed on `:root[data-brand]`. |
| `lib/brandHook.ts` | Main chunk, a few lines: `useBrandStyle(game, meta)` in App imports `lib/brand` and applies the resolved brand (null on the title). |
| `canvas/brand.ts` | `setCanvasBrand` / `brandLook`. `RestaurantView` has one new optional `RenderOptions.brand` (omitted = the page's brand, `null` = none) and dresses staff in `drawStaffMarker`; nothing else in canvas changed. The canvas awning comes from `--awning`, which `applyBrand` sets (handson's `awningColours` already read it). |
| `screens/planning/BrandTab.tsx` (+ `.css`) | `BrandCard`, `BrandSheet`, `Wordmark`, `Logo`. Lazy from RestaurantTab. |
| `components/PostcardDialog.tsx` | `PostcardDialog`, `PostcardButton`. Lazy from Evening; BrandTab imports it. |
| `lib/postcard.ts` | `postcardInfo`, `drawPostcard`, `roomPicture` (a hidden on-page canvas for a moment, so the theme and brand awning resolve), `makePostcard`, `offerPng`, `saveWinPicture` (WinScreen's old `savePicture`, moved). PNGs go out through `saveFiles.offerFile`, which now takes a Blob too (the `downloads` capability inside claude.ai, else `<a download>`). |
| `components/Avatar.tsx` | Optional `uniform` prop, spread over the spec. |
| `components/Shopfront.tsx` | Awning and name board read `--brand-primary/-accent/--on-brand-primary` (theme fallbacks), optional `logo`. Now lazy on the title screen too (main-chunk relief, below). |
| Saves | `PathMeta.brand?: string` (absent = default). `saveCheck.ts`: `brand: opt(str(80))`, then dropped if it fails `BRAND_RE` (a bad code shows the default, the save still loads). `SlotSummary.brand` (cleaned in `pickSummary`, `opt(str(80))` in the account header schema) for Your games. `autosaveKey` includes it, so saving a brand saves the game. Reducer action `{ type: "brand", code }`. Corpus: `r12-owner-branded-d40.json.gz` (an r11 owner save with a brand set through the reducer); `corpus.test.ts` treats `r1N-` files as generated. |

### Left out, and why

- **Hands-on kitchen sprites** don't wear the uniform: that canvas is the `handson` package (a sim package, and another
  builder's ground); its awning does follow `--awning`.
- **MyShift** (career) shows no brand card: the header already wears the employer's logo; a read-only card there would
  be a second place to say "not yours yet".
- **Empire per-shop logos on the world map**: the strip and every shop share one brand; drawing it on map pins would need
  the Empire tab's map code (not B's).
- A dedicated **receipt**: the postcard is the receipt-like keepsake; the Evening's sums table keeps the theme look.
- Picking a postcard layout separate from the menu style (it follows the brand, one less choice).

### Merge notes

Touched files others may also touch: `App.tsx` (one hook line, one `onBrand` prop), `screens/Planning.tsx` (prop
thread), `screens/planning/RestaurantTab.tsx` (props + one lazy card at the end — E adds a card too),
`screens/Evening.tsx` (one lazy `PostcardButton` in the head — A animates this file, E adds a mount point),
`screens/TitleScreen.tsx` (Shopfront import → lazy; C/G add buttons), `screens/planning/MenuTab.tsx` is **not** edited
(the header is styled by CSS on its existing structure: `.menu-layout > .stack--sm > .row:first-child`; if F changes that
row's position the style follows the first row), `canvas/RestaurantView.ts` (import + one option + one line in
`drawStaffMarker` — A owns canvas), `state/saveCheck.ts` (two schema lines + one cleanup — F adds custom dishes),
`state/saveStore.ts`, `state/useSaves.ts` (autosave key gains `:${m.brand}` at the end), `corpus.test.ts` (legacy filter).

### Checks (built dist)

- **Main JS 199.18 → 196.71 kB** (budget 200). The brand added ≈ 1.7 kB to the main chunk (the hook, two lazy mounts,
  the prop threads, the save fields); the title screen's Shopfront picture (4.5 kB) moved to its own chunk to pay for it
  (a same-size empty `<svg>` holds its place for the frame it takes to load). New lazy chunks: `brand` 8.87 kB (+ CSS
  2.7 kB), `BrandTab` 7.73, `postcard` 9.42, `PostcardDialog` 2.65 (+ CSS 4.6), `Shopfront` 4.59, `brandCode` 1.35.
  Changed: `RestaurantView` 38.57 → 38.69, `StaffTab` 14.29 → 14.44, `SlotPicker` 9.37 → 9.64, `WinScreen` 6.29 → 5.56
  (the picture code moved out), `saveCore` 9.28 → 7.10 + a 2.43 kB `saveCheck` module chunk (the cleaned schema now
  shares `brandCode` with the brand chunk), `saveFiles` 3.87 → 3.92.
- Tests: game 536 → 556 (`round12.brand.test.tsx`, 20); all packages pass.
- Type audit normal and Bigger: 117 screens each, 0 text < 13 px, 0 errors. (The first run found 4 runs < 13 px on the
  Restaurant tab: the shopfront's "Open" / "Today you're the boss" drawn at 300 px wide; `<Shopfront small>` leaves them off.)
- Probe within the baseline, no baseline change: the first run counted more `covered` / `underBar` (the header logo chip
  and a flex name row made the header taller, the menu header and evening stripe added height). The chip now sits inside
  the name's line box, the menu header's 6 px frame is taken back by a −6 px margin, and the evening stripe is a
  box-shadow with the Postcard button at the head's top right, so nothing on any screen moves down. Checked per screen
  against master's own probe at 768×1024 (the run that was one over): identical.
- Headless balance unchanged: typical 180/200 (90.0 %), cheap 136/200 (68.0 %), nohire 0/200 (0 %); no sim package touched.
- Playtest 1024×768 touch, built dist (shots `scratchpad/shots/r12/B/`, 18 + two downloaded PNGs): new game "Rosa's
  Kitchen" → its derived brand → Brand kit: Shield, Chilli, Sign caps, Navy / Butter (also typed as a hex), Waistcoat in
  Cherry, Chalkboard → saved → header chip, card and shopfront, chalkboard menu header, a server's card in the waistcoat,
  service with the server in the waistcoat and the awning in navy/butter → Evening → Postcard: Wide and Tall saved
  through the download path → reload → Continue: the brand is back → Your games shows the logo → a round-7 corpus save
  ("Rosie's") shows its derived brand (Shield · Cupcake · Modern). 0 controls under 44 px in the kit; 0 page errors.


## Round 12 — C: daily challenge, chapters and Quick year

### Today's challenge

- **Title › Today's challenge** (one button, under Your games / New game) opens a lazy intro screen
  (`screens/Challenge.tsx`): the date ("Tue 10 Nov · same for everyone today"), the scenario's name and one line, the
  restaurant and street, the goal in words, the scoring rule, **Start** / **Carry on: day N of 5** / **Start again**
  (confirm), today's best with its code, and **Your best days** (top ten).
- **One scenario per UTC date** (`lib/challenge.ts`): FNV-1a of the date picks the seed, street, name and start day
  (28–48); `dayNumber % 6` rotates six templates — Rescue the café, Rush week, Inspector due, Staff walked out, New
  rival opened, Festival weekend (Thu–Mon). `buildChallenge` runs the real sim with sim-core's scripted owner
  (`runStrategyDay`, `typical`, or `cheap` for Rescue) to the start day, a few days per slice behind a progress bar
  (≈0.1–0.7 s), then sets the problem up with ordinary commands only: REMOVE_MENU_ITEM (the best seller, Rescue), FIRE
  (all but one chef, Walkout), SET_MENU_ITEM ×1.2 prices (Rival), SET_ROTA weekend off for half the team (Festival).
  The goal's number comes from the restaurant's last week and is stored in the run (`ChallengeMeta.target`). Same date
  ⇒ byte-identical state (tested).
- **Play**: the normal game view on Normal, with a bar under the header (`ChallengeHud`): name, "Day 2 of 5", the goal,
  a meter, where it stands; on the fifth evening "Last night done. Next day shows your score." Any service can be
  watched, skipped or played hands-on. No save slot is touched: the run is packed (saveCodec) into
  `full-plate:challenge:v1:run` every morning, evening and service start, and goes through `saveCheck` on load.
  Reloading and pressing Today's challenge → **Carry on** resumes (tested in the app and in the playtest). A run from
  an earlier date is cleared ("Yesterday's run ended at midnight (UTC)"); only today's date is playable. Dev builds
  accept `?challengeDate=YYYY-MM-DD`; the shipped build ignores it.
- **Score screen** (`screens/ChallengeScore.tsx`, after the fifth evening's Next day, or a bust): the goal line
  (done / missed; Inspector says which night it was), Goal (1,000 if met, else up to 600 for how close) + Takings
  (1 per £5) + Reviews (guest-weighted rating × 100) − Losses (1 per £5 binned or spent on incidents, 10 per walkout,
  300 if the bank closed it). Scripted owners score ≈1,000–2,800. A **six-character code** (Crockford base 32: date
  mod 64, score 17 bits, 7-bit check; shown "FG4 X9V", Copy button) and **Compare**: type a code (any case, spaces or
  dashes; I/L read 1, O 0) → You vs Their code side by side with the day each was from and "They win by 250."; a wrong
  letter is caught ("That code doesn't add up."). Try again → the intro; Title screen.
- **Bests**: `full-plate:challenge:v1:best` (best per date, last 120 dates); a score that enters the all-time top five
  is also written as an onboarding-flag key (`full-plate:onboard:v1:challenge:<date>:<score>`), which the existing
  prefs sync already mirrors to the account (cap 50 flags, so at most a handful of these); the list merges both.

### Chapters

- Owner games, year 1, before the fork, not in a challenge: on the evening day 30·N ends, a lazy dialog
  (`screens/ChapterCard.tsx`) "Chapter N done · Chapter N of 12 · days …": 1–5 stars (1 + month in profit + average
  ≥ 3.5★ + ≥ 4.2★ + popularity up), profit / reviews / covers / popularity tiles, one "Next: …" line (the first thing
  missing; the last chapter says the visitors are coming), one button. Dismissed = `PathMeta.chapterSeen` (saved, in
  the schema). `paths.ts chapterDue` decides. Presentation only.

### Quick year

- Lease screen switch **Quick year** (off by default): `PathMeta.forkDay = 120` (`QUICK_FORK_DAY`). The fork turned out
  to be game-side state, not a sim rule, so **no sim package changed**: modules that read the fork day are
  `state/paths.ts` (`forkDayOf`, `forkDue`, `forkMilestone` — profitable days asked scale 90 → 30), `gameReducer.ts`
  (`settle`, the `fork` action), `screens/Evening.tsx` (the Sunday fork hint), `screens/paths/ForkCard.tsx` (kicker "A
  quick year done") and the chapter count (4). Unset ⇒ 365 exactly as before (sim state identical, tested). "Start over
  with the same restaurant" keeps it. Validated in `saveCheck` (120–365). Scripts `corpus.gen.ts` / `audit-saves.gen.ts`
  still use `FORK_DAY` (they build 365-day saves on purpose).
- "How do I win?" adds the chapters, Quick year and Today's challenge.

### Bundle

- Main chunk 199.18 → **199.02 kB**: the morning post (`EventModal`) is now a lazy chunk (2.9 kB, fetched as soon as
  an event evening starts), which pays for the title button, the routes and the fork-day plumbing. New chunks:
  `Challenge` 6.2 kB, `ChallengeScore` 4.8 kB, `challenge` (lib) 9.4 kB, `ChapterCard` 2.4 kB, `challenge.css` 6.8 kB.
  Never import `lib/challenge.ts` or the three screens statically from main-chunk code.

### Left out

- No Settings row (chapter cards are one tap to close; a switch would have cost main-chunk bytes).
- The probe/audit walk doesn't visit the challenge screens (that harness is D's this round); the playtest checked them
  for text < 13 px, controls < 44 px and sideways scroll instead (none).
- The code holds only the total, so Compare can't show the other player's breakdown.

### Checks (built dist)

- Tests: game +14 (`round12.challenge.test.tsx`: determinism and rotation, set-ups, score sum, code round-trip and
  typo, bests and the account mirror, run save + schema, Quick year fork at 120 (and not at 120 in a normal game) with
  both paths stepping on, chapters due/seen/stars, title button, score + compare, the app flow including resume and
  "Next day → score"). One copy change kept (`r7shell` pins the fork's "for a whole year" line).
- Headless balance unchanged: typical 90.0 %, cheap 68.0 %, nohire 0 % (200 seeds).
- Type audit normal and Bigger: 117 screens each, 0 text < 13 px, 0 errors, within baseline. Probe: within baseline,
  no baseline change (two full runs on a loaded machine showed a 768-px `21-service-4x` "covered 4" and a crashed
  1280 tab; reruns of this branch and a master build gave the baseline exactly, so both were timing).
- Playtest 1024×768 touch (shots `scratchpad/shots/r12/C/`): title → Today's challenge (Rush week, Two Forks) →
  Start → bar "Day 1 of 5 · Serve 490 guests"; reload → Carry on day 1; five days skipped (reload on evening 3 →
  Carry on day 3); fifth evening says Next day shows the score → 1,258, code FG4 X9V; a typed "FG5-whq" → "They win
  by 250."; "ABCDEF" → "doesn't add up"; Try again → intro with today's best. Lease: Quick year off by default, on →
  day 1. A quick-year save at day 120 (typical owner): chapter 4 card (3 of 5, "That's the year…") → closed in one
  tap → next evening the fork card, kicker "A quick year done". Text ≥ 14 px and no control < 44 px on the challenge
  screens, no sideways scroll, 0 page errors.

## Round 12 — E: a voice with an edge, a rival with attitude, regulars with storylines

Humour that treats a 14-year-old as clever, and people instead of market segments. Everything below is worked out
from the seed, the day and the sim's own results (`GameState.history`, `log`, `staff`, `menu`; Stars' critic reviews),
so a save says the same thing on every load and on every device. **Nothing is stored** (no new save field, no
PathMeta key, no localStorage) and the sim is untouched. Tests: `round12.voices.test.tsx` (game),
`content/test/round12.voices.test.ts`.

### On screen

| Where | What | Code |
| --- | --- | --- |
| Planning, top (owner games) | **Food Gossip**: the district's station (Pier 104, Campus 87.6, High Street FM, Park & Ride Radio) and one line for this morning. **More** (44 px, `aria-expanded`) lists the last seven mornings, newest first. Text only: no motion, no sound. | `components/GossipTicker.tsx`, `lib/gossip.ts` |
| Evening | **Plate Expectations** — Ruth Lessley's review on her visit nights (headline, stars, review, sign-off); **Your regulars tonight** (a newcomer's intro, a VIP order met with its photo, or the bad branch); the **framed clipping** on the night it's earned; **Tomorrow on Pier 104** — the line tomorrow's ticker will open with. One mount, after "What people said". | `components/EveningExtras.tsx` |
| Restaurant tab | **Across the road**: the rival's portrait, name, restaurant and personality; "who's winning on reviews" for the last complete week, the winning streak, their last three posts; the **framed clipping** badge once earned. Beside it, **Regulars** (who's a regular, open VIP orders) and **Open the Regulars book**. | `components/RivalCard.tsx` (`RivalCard`, `RegularsCard`), `lib/rival.ts` |
| Regulars book (sheet) | Each regular so far: portrait, job, usual dish, the story so far (bad-branch beats in soft ink), the open **VIP** order with "on your menu" / "not on your menu" and what meets it, and the photos (polaroids) they've left. | `components/RegularsBook.tsx`, `lib/regulars.ts` |
| Service floor | Regulars due tonight and the blogger are named guests: tap their table and a name tag ("Priya Nair", "Ruth Lessley (food blogger)") shows over it. | `lib/regulars.ts floorNames`, canvas `guestNames` |

### How each voice works

- **Gossip** (`gossipFor(game, day)`): a line for the morning of `day` reads only results up to `day − 1`, so past
  mornings never change. Precedence: opening day → the clipping → a regular's beat (its gossip line is the beat's
  reward) → the blogger's verdict → "Ruth Lessley is in the area" (her visit morning) → the guide critic (Stars: a
  rewritten `criticText.localCritic` line) → hard news (closed, a 1★ review, a hire, a dish ran out, a loan, new decor; demoted to soft news when the
  same kind also happened the morning before, so a dish running out every night isn't the headline every day)
  → Monday's rival result → soft news on 60 % of mornings (5+ walk-outs, a 5★ review, a rush ≥ 20 and 1.3× the recent
  average, a strong day, a loss, a quiet night ≤ 15 and < 0.6×, the best dish, a sorted problem) → a running joke every
  third morning on its day (Clive Halfway, the critic who never finishes; the council's bin lorry; episodes in order)
  → patter. A reaction quotes the real numbers ({covers}, {walkouts}, {dish}, {staff}).
- **Rival** (`rivalFor(seed, district)`): name from 16 × 12 names, one of **8 personalities** (Showman, Purist,
  Influencer, Penny-Pincher, Old Pro, Health Nut, Grill Boss, Fusion Fanatic), a restaurant from the personality's
  patterns. Weekly score = 3.3 + district lean (±0.1) + a seeded wobble (±0.3) + 0.006 × (the player's standing − 50),
  where standing is 20 × their average night over the four weeks before (worked out from saved results, never from
  live popularity, so a week's score never moves later). The player's score is their real nightly average that week
  (Monday–Sunday); a week with no open night is a forfeit ("You were shut all last week, so … wins by default"). Posts on 2–3 seeded mornings a week: "your bad night" (4+ walk-outs or
  under 3★), "your good night" (4.3★+ or a rush), else who led last week (or "close"). **Three weeks running** ahead
  earns the clipping, once, the Monday after: a gossip line and a badge on the Restaurant tab (cosmetic: not a decor
  item, so no sim number can move).
- **Blogger** (`lib/blogger.ts`): first visit day 8–12, then every 18–24 days (seeded). Her stars: the night's real
  average − 0.25, − 0.5 more if 3+ and over 15 % walked out, rounded, 1–5; open but nobody served (no stock) is 1★.
  A day shut with Close tonight gets its own (rude) post about the door.
- **Regulars** (`regularsFrom(seed, history)`): ten people join in a seeded order — the first on day 1, then 4–7 days
  apart — each on their first open day from their planned day, one a day, and only while fewer than **3** stories are
  running. The intro is beat 1; beats 2–5 are VIP orders: a dish from the beat's list (one that sold that day if any) on
  a weekday 5–8 days ahead. Met on that weekday (or a later one) when the dish sold and the night averaged **3.5★+**:
  the story moves on, a photo goes in the book and the beat's gossip line plays next morning. A beat with a `bad` branch
  moves on after a poorer night too (no photo: the date talked about his car); one without waits for next week ("they
  came but it wasn't a good night").

### Bundle

All of it is lazy. Main chunk **199.18 → 198.95 kB** (the three mounts and the VIP glossary entry cost ≈ 0.6 kB;
making `RestaurantTab` a lazy chunk paid for them). The voices data and libs are their own chunks (`vite.config.ts`
sends `content/src/voices.ts` and `data/{gossip,rival,regulars}.json` to `voicesData` instead of the start-up
`content` chunk); `content` grew 186.4 → 190.3 kB for the blogger's text in `criticText.json`.

### Left out, and why

- **No stored state.** The 400-day history cap (sim-core `HISTORY_MAX`) is the horizon: in a game past day 400 a
  beat or the clipping earned more than 400 days ago is re-derived from what the history still holds, and can drop
  out of the book. A memo in PathMeta (written by the reducer at END_DAY) would fix it, but the libs would have to be
  in the main chunk, which has no room. Same save, same text holds regardless.
- **Floor names are cosmetic memory**: a name stays on the party it was first given to for the day; a reload
  mid-service may give it to another party of the same kind.
- **No tag without a tap**, and the Service side panel doesn't name the guest (Service.tsx is Builder A's this round).
- The clipping is a badge, not a decor item: adding it to the decor catalogue would touch the decor content the sim
  reads (and the Decorate tab's counts).
- Career mode has none of this (the employer's restaurant isn't the player's).

### Checks (built dist)

- Main JS **199.18 → 198.96 kB**. New lazy chunks: `voicesData` 56.4 kB (JSON + validator), `voices` 3.0 kB (libs),
  `RestaurantTab` 5.0, `RegularsBook` 3.1, `EveningExtras` 2.9, `GossipTicker` 1.4; css `voices` 4.2 kB. `content`
  186.4 → 190.3 kB (blogger text), `RestaurantView` 38.6 → 39.1 kB (the name tag).
- The ticker is not shown on the wide Empire / Stars tabs (it pushed the stock warning under the sticky path strip:
  probe `covered` 5 → 7; back to 5).
- Probe baseline re-set: **term / targets<44 / targets<24 +1** in every run — the VIP term on the Restaurant tab's
  Regulars card; `underBar` at 1280×800 Normal 30 → 47 (the ticker adds a row to the planning screens, so more of a
  long menu sits under the dock until scrolled; every other run's `underBar` came in lower). Type audit Normal and
  Bigger: 117 screens each, 0 text < 13 px, 0 errors.
- Headless balance unchanged: typical 90.0 %, cheap 68.0 %, nohire 0 % (200 seeds × 365 days).
- Playtest 1024×768 touch (shots `scratchpad/shots/r12/E/`): a new game through the UI to day 19 (starter menu, two
  hires, restock each evening, Skip to evening): opening-day line, hire line, ran-out line, the 7-day list; Dev joins
  day 2, Ray day 8; Ruth Lessley "spotted" the morning of day 9 and her 4★ "getting good, and it knows it" review that
  evening; Ray's first VIP order met on day 16 (photo in the book); rival card "You're winning on reviews: 4.6 to their
  3.4"; two reloads of the same save gave identical ticker, rival and book text; 0 page errors.

| `packages/content/src/customDish.ts` | The content transform (`applyCustomDishes`, shaped like `applySoftDrinks`), the maths (`customDishFacts` / `deriveCustomDish`, `guessPopularity`), the recipe check (`checkCustomDish`, `cleanDishName`), and the game-side helpers kept here so they ride in the content chunk: `makeCustomDish`, `addCustomDish`, `inventInto`, `foldCookbook`, `cookbookStep`, `newDishReview` / `withNewDishReview`, `canInventIn`, `syncCustomDishes`, `customBase`. |
| `packages/content/data/customDishText.json` | The eight first-night lines (`newDish`). |
| `game/src/sim.ts` | `customRef` (the library pack the maths reads), `syncCustomDishes`, `cookbook` (sync + fold, once per reducer step), `cookingBase` (a fresh pack object for sim-stars' signature memo when dishes change). |
| `game/src/state/gameReducer.ts` | `{ type: "invent", dish }`; `appReducer` calls `cookbook()` after every step. |
| `game/src/state/paths.ts`, `saveCheck.ts`, `useSaves.ts` | `PathMeta.customDishes` / `cookbookDay`; the schema (types, ranges, name cleaning, the content recipe check, ≤ 12, no duplicate ids, every `custom:` id on the menu or set menu must be in the cookbook); autosave on a new recipe. |
| `game/src/screens/planning/CookbookStrip.tsx`, `InventDishSheet.tsx`, `invent.css` | The strip (lazy from MenuTab) and the sheet (lazy from the strip). |
| `MenuTab.tsx`, `Planning.tsx`, `App.tsx`, `Evening.tsx`, `lib/library.ts`, `lib/customDish.ts` | One lazy mount, the plate emoji in rows, the `onInvent` prop chain, `withNewDishReview` on the review list, `custom:` ids kept out of the recipe book, types. |
| `sim-core/src/util.ts` | The one sim-core change: the per-pack dish index is rebuilt when the pack's `dishes` array is replaced (`idx.dishList !== content.dishes`). No rule, number or RNG draw changes. |

How it hangs together: the recipe (inputs only) is saved in PathMeta, never in GameState. After every reducer step the
owner packs (`content` and `fullContent`) get their `dishes` array replaced by shipped + derived dishes (memoised on the
recipes array, so a tick costs one comparison); sim-core re-indexes because the array is new. The derived numbers are
a pure function of the recipe and the library pack, so a reload, an import on another device or a replay gives the
same dish. Ids are `custom:` + 8 base-36 characters hashed from the seed, day, count and name.

### Settings

None added. Motion: the sheet uses the Dialog's existing 200 ms pop (already off under reduced motion); the strip and
the icon toggles have no transitions. No sound.

### Left out, and why

- **Empire:** the dishes are in the pack every shop the player runs hands-on cooks from, but the brand formula still
  comes from the shipped presets (`extras.formulas`): putting an invented dish into a formula needs a picker in
  EmpireTab, which is outside this round's files.
- **Stars "refine":** skipped (time). The Stars game cooks invented dishes (signatures are memoised per pack object, so
  `cookingBase()` hands it a fresh object when the dishes change).
- **Editing or deleting a recipe:** not offered — a recipe's numbers are its identity, and the cookbook is a record of
  what she made. Take it off the menu with ✕ and it stays in the book.
- **A glossary term for "cookbook" / "signature dish":** plain words instead (main-chunk bytes).

### Checks (built dist)

- Main JS 199.18 → **199.97 kB** (budget 200): the strip (2.6 kB) and the sheet (8.8 kB) are lazy chunks, and the
  logic lives in the content chunk (186.4 → 196.4 kB). The main chunk carries the reducer step, the lazy mount, the
  plate emoji and the prop chain. Getting there meant writing those few lines without optional chaining (Babel's
  `?.` output is long) and moving every helper into content; the next main-chunk feature still has to move
  something out first (D's Settings split).
- Type audit normal and Bigger: 117 screens each, 0 text < 13 px, 0 errors. Probe: every count equal to master
  `496776e` except **768×1024 normal covered 33 → 37** (baseline raised): all four are the speed deck on the 4×
  Service shot. The walk reaches Service from the Menu tab, which is now longer, and Playwright's scroll to the
  off-screen "Speed 4" button lands the deck under the floor canvas. Opened from the top of the Menu, both master and
  this branch put the speed deck at y ≈ 1097 on a 1024-tall portrait screen, below the fold — a pre-existing layout
  issue for D's phone/portrait work, not something the cookbook adds.
- Playtest (built dist, 1024×768, touch; shots `scratchpad/shots/r12/F/`): new owner game, starter menu; invent a
  sensible risotto ("A slow seller": students might try it) and The Big Spender (5 luxury ingredients × 3, suggested
  £196.45: "A hard sell"); both on the menu with their plates; two days; day 1's reviews open with the first-night line
  for the risotto; the sim's own reviews name it on day 2; the cookbook shows 2 and 0 sold; Save to a file → a fresh
  browser profile → Load a save file → Continue: both dishes in the cookbook and on the menu. 0 page errors.

## Round 12 — G: visit a friend, and an invite-only co-op day

Social play without chat or strangers: everything opens with a code someone gave you, and nothing a visitor or guest
sends is free text. Over the artifact runtime's `db` (no server); on GitHub Pages or signed out every entry point says
"Sharing needs the Claude link…" (or "Sign in to claude.ai…") in one line. Design, data layout, safety and the co-op
decision with its numbers: **`docs/COOP-NOTES.md`**. Tests: `round12.visit.test.tsx` (17).

### On screen

- **Title › Visit a friend** (ghost button under New game). One code box (`ABCDE-23456`; case, spaces and dashes
  ignored) and a nickname (letters, digits, spaces, ≤ 16; filtered while typing, remembered on the device). The code
  opens whichever it is: a shared restaurant or a co-op day.
- **A visit** (read-only): the friend's dining room drawn by the real floor renderer in its empty-room preview (their
  tables, decor and sign), **This week** (nights open, covers, takings, profit, average rating — tipped terms), the
  **Menu** (dishes on, prices), **The team**, **What guests said** (the sim's reviews), and **Leave a review**: five 44 px
  star buttons and eight compliment chips (pick up to three), Send. "You've reviewed X today. Come back tomorrow."
  after one; "This is your own restaurant…" on your own code.
- **Restaurant tab › Friends** card (lazy): **Share my restaurant** → the code large, **Copy**, **Update**
  (re-share, same code), **Stop sharing** (the snapshot and its reviews go; the next share gets a new code). Under it,
  **Visitors**: stars, nickname, date and compliments, newest first (≤ 50 kept). Then **Plan tonight with a friend**:
  your nickname and **Invite a friend**.
- **Co-op panel** (host, bottom left, folds to a pill; lazy; mounted by App while this device hosts): the code until
  someone joins, then "Alice (you) with Bob · link N ms", the friend's last emote for 4 s, the plan when one comes in
  ("Bob sent a plan for tonight: Take off Margherita · Lasagne at £11.50 · Sam has tonight off") with **Use it** /
  **Not this time**, the six emotes, **End the co-op day**. It follows the game through service and the evening.
- **Co-op guest screen**: "Co-op day · you're Bob", "Chez Alice with Alice", emotes, then by stage: **Plan tonight
  for Alice** (each dish a toggle plus a price stepper; each staff member a toggle for tonight; "Send plan to Alice";
  "Alice used your plan." / "…kept their own plan this time."), "Alice is running tonight's service", **Tonight at …**
  (covers, walkouts, takings, profit, rating, best dish), or "Alice ended the co-op day" / "The two hours are up".

### Where the code lives

`state/share.ts` (db access, codes, names, the snapshot and its checks, reviews, the private record), `lib/visit.ts`
(the visit's throwaway room state, week totals), `lib/coop/protocol.ts` (documents, emotes, board/evening, plan →
commands), `lib/coop/session.ts` (DocWriter, join/resume, watchers, RttMeter), `lib/coop/hostFlag.ts` (the host flag,
lazy) and `lib/coop/flag.ts` (main chunk: `useHostOn`, `loadFriends`), `lib/coop/hand.ts`; screens `VisitFriend.tsx`
(entry; re-exports the dock and the card so all three share one chunk and one import site), `VisitRoom.tsx`,
`VisitShareCard.tsx`, `CoopShiftDock.tsx`, `CoopShiftGuest.tsx`, `CoopShiftParts.tsx`, `visit.css`. App: a `friend`
shell view and the dock mount; TitleScreen: `onVisit`; RestaurantTab: one lazy card; Planning: **the Stock tab is now
lazy** (see Checks). `scripts/lib/mockClaude.mjs` (the mock runtime, reusable) and `scripts/playtest-friends.mjs`.

### Settings, motion, sound

No new switch: nothing moves (an emote appears and goes after 4 s; no animation) and nothing makes a sound. All
controls ≥ 44 px; text ≥ 13 px; touch and keyboard (the stars are pressed-state buttons, the chips too).

### Left out, and why

- The real-time shared hands-on shift (COOP-NOTES "Why not"): the db's documented 30 s fallback delivery and write
  budget. `HandsOnShift` is unchanged (no `remote` prop).
- Watching a pretend service in a friend's room: the visit draws the empty room only (no customers); simulating their
  night on the visitor's device would need their stock and RNG in the snapshot.
- ~~B's brand kit on the share~~ — done in the Round 12 review: the Friends card fills `ShareSnapshot.brand` from
  `meta.brand` (as plain fields; `VisitShareCard.shareBrand`), and the visit header shows the owner's logo
  (`VisitRoom.visitBrandLogo`, every field re-checked by `parseBrand`). The visited room's awning still wears the
  visitor's own colours (the canvas reads the page's brand).
- A word filter for nicknames (none exists for restaurant names either).

### Checks (built dist)

- Main JS 199.18 → **195.14 kB**. The friends entry points alone took it to 200.74 kB (each `lazy(import())` site
  carries a preload list); after merging the three into one import site (`loadFriends` in `lib/coop/flag.ts`) and
  moving the host flag out, 200.26 kB, so **the Stock tab became a lazy chunk** (5.68 kB, "Opening the store room…"
  fallback, like Staff and Decorate). New chunks: `VisitFriend` 42.8 kB JS + 4.7 kB CSS (the visit, both co-op screens,
  the Friends card, the data layer), `StockTab` 5.7 kB.
- Tests 1,241 → 1,258 (+17, `round12.visit.test.tsx`). Type audit normal and Bigger: 117 screens each, 0 text < 13 px,
  0 errors, within baseline. Headless typical / cheap / nohire unchanged (sim packages byte-identical to master).
- Probe: normal runs equal to the baseline; the Bigger runs' `covered` rose 4–5, all on the live `21-service-4x` frame
  (the speed buttons under a status popup that depends on how many ticks a loaded machine ran in 6 s; nothing here is
  mounted there). Baseline not updated. The Friends card on `13-planning-restaurant` (off-db: one line) adds no counts.
- Playtest (`scripts/playtest-friends.mjs`, two contexts on the mock runtime, 1024×768 touch; shots
  `scratchpad/shots/r12/G/`): share → code; visit (room, week, menu, team, reviews) → 4★ + two compliments → the
  owner's Visitors list; second review the same day refused; invite → join → nicknames both ways, "link N ms"; the
  guest's plan (dish off, price up, staff toggled) → "Use it" → the host's menu changed, guest told; emotes both ways;
  service → the guest sees "running tonight's service" → Skip to evening → the guest sees the numbers; End → the guest
  sees it, the panel goes; no-db context: both entry points show the one line. 0 page errors.

## Round 13 — A: a lighter floor at 4×, easing off when it can't keep up, one stacking scale, the probe in CI

Nothing here changes what happens in the game: the sim packages are untouched (headless typical / cheap / nohire
90.0 / 68.0 / 0 at 200 seeds), nothing new is in GameState or the save, and the floor draws the same picture.

### What was slow (R12-F6), and how it was measured

`scripts/perf-floor.mjs` scripts the R8.6 / R12.8 method so anyone can repeat it: the built dist under `vite preview`
on 127.0.0.1, headless Chromium with the GPU off (software raster), the audit save `owner-planning`, service opened at
1× and left to fill until 12:40, then the speed under test, a 4× CPU throttle (CDP `Emulation.setCPUThrottlingRate`),
600 ms to settle, and every rAF interval for 5 s (12:40 → about 16:30 at 4×: the lunchtime rush, queue and all). It
taps rather than clicks (a mouse left over the page makes Chromium send a hit-testing mousemove after every layout,
~4 ms a frame under the throttle — not something her tablet does). It reports median / mean / p95 gap, frames over
20 ms ("dropped") and vsyncs missed, plus the renderer's JS per frame (`?perf=1`).

- `--passes` runs the same window with `window.__fpPassProfile` set: the renderer flushes the canvas to pixels after
  each paint pass (a 1×1 `getImageData`) and times it, so each pass's figure is its JS **and** its raster — the part
  the rAF callback's own timing can't see (Chromium rasterises a 2D canvas when the frame commits). The flush slows
  the frame, so a `--passes` run's gaps aren't comparable; the gap tables come from plain runs.
- `--bench` is the renderer alone: `floor-bench.html` + `src/dev/floorBench.ts` (dev server only, not in the build)
  open the same save, run the sim like the app at 4× (8 ticks a second, so frame *i* draws tick 8 + i·8/60), and draw
  300 frames back to back, each flushed, under the 4× throttle: **ms of canvas work per frame**, same states and same
  times for every build. `FP_BENCH_ROOT` benches another checkout (copy the page and `src/dev/` into it).
- `--trace <dir>` keeps a Chromium trace of the window; `scripts/perf-trace.mjs` sums it by event and thread.

The numbers below were re-taken on a quiet machine (load 1–2, 2 cores) at the end of the round.

What the profile showed on the Round 12 build (ms per frame, 4× throttle, 1024×768 floor 632×643 at dpr 1):
`tables` 4.1 (occupied tops redrawn over the cached ones, then plates or menus on top: 3–4× overdraw), `kitchen` 1.6
(**the ticket cards**: each label drawn under the sway's ±1.2° rotation, which software raster does glyph by glyph as
paths — 1.2 ms for five cards), `people` up to 3.5 in the app (**sprite builds**: every new guest is a new look, ~2.2
new sprites a frame at 4×, each a fresh canvas and ~40 path fills, 1.2 ms each under the throttle; and the cache
cleared itself completely at 400, rebuilding the whole room in one frame), the badges and name tags 0.5–1 (text and
discs every frame). JS per frame was 2 ms; the rest was raster.

### What changed (`canvas/stamps.ts`, `canvas/RestaurantView.ts`, `canvas/scene.ts`)

- **Stamps** (`StampCache`): small pictures drawn once and blitted — ImageBitmaps where the browser has them (~25%
  quicker to blit than a canvas in software raster), sized in whole device pixels so they blit 1:1, LRU-capped at 480,
  cleared on resize / layout / palette / decor change. `exact` stamps keep their quarter-pixel position (baked into
  the bitmap) so a table top lands exactly on the cached table under it.
  - an occupied table: top + menus or plates in one stamp (per table, stage, party size, decor); a dirty table: top +
    crockery (clipped to the top, so the top's shadow isn't laid twice); the mood face (three per table size);
  - **place settings now live in the cached scene** (`paintSettings`), covered by those stamps when a table is in use;
  - the ticket card, its pin and its dots: one stamp per (table, age colour, plated dots, tilt), the tilt quantised to
    0.2° steps (under 0.1 px at the card's corner) and drawn as before, then blitted upright; the plates on the pass;
  - table-number badges (free / taken); staff name tags (measured once per name, not every frame);
  - the burner glow: one gradient faded by the flicker (was a new gradient per burner per frame).
- **People** (`PersonCache`): the same pictures as handson's `SpriteCache` (same `drawPerson`, box, key and 8-frame
  walk), as ImageBitmaps, LRU (drops the oldest eighth at 900, never the whole room), and a **build budget** of three
  new pictures a frame: past it, a walker shows its last drawn frame for that frame (16 ms) instead of the floor
  stalling. handson's own `SpriteCache` (the hands-on kitchen) is unchanged.
- Off-canvas walkers (arriving, or gone up the street) aren't drawn; at most 16 "+£" notes in the air; one customer
  map per frame shared by the passes; `drawBeats` compacts in place; `label()` touches `letterSpacing` only for the
  labels that use it; **one named dpr cap**, `MAX_CANVAS_DPR = 2` (`lib/perfMeter.ts`), used by `canvasDpr()` and
  `RestaurantView.resize`.
- Not changed: the static scene cache (it already held floors, walls, decor, the awning and the furniture, keyed on
  layout, name, palette and decor), the evening light, the glow bands (a thick stroke is cheaper than a mostly-empty
  bitmap of the same ring — measured), the patience rings, the scene blit.

### Numbers (before / after; exact commands so they can be repeated)

**Renderer alone** — `node scripts/perf-floor.mjs --bench --passes` (FP_PERF_RUNS=5, best of five, 4× CPU throttle,
software raster; `FP_BENCH_ROOT=<checkout>/packages/game` for the other builds, with `floor-bench.html` and `src/dev/`
copied in). Measured on a quiet machine (load 1–2); runs within ±10%. ms of canvas work per frame:

| floor | Round 11b (`496776e`) | Round 12 (`7e5ad5a` + profile hook) | Round 13 A |
|---|---|---|---|
| 1024×768 (632×643, dpr 1) | 7.9 | 7.8 | **5.4** |
| 390×844 (372×268, dpr 2) | 8.5 | 8.8 | **5.9** |

Per pass, Round 12 → 13, same session (ms/frame): 1024 — tables 2.63 → 1.58, kitchen 1.06 → 0.88, overlay (badges)
0.35 → 0.22; 390 — tables 3.39 → 1.50, kitchen 1.64 → 1.02, overlay 0.76 → 0.28; scene, glows, staff, people and
beats within noise. In the app at 4× (`--passes`, where guests keep arriving) the people pass was up to 3.5 on Round 12,
2.7 of it sprite builds (2.24 builds a frame); PersonCache's budget caps that at three builds a frame.

**In the app** — `node scripts/perf-floor.mjs` (R12.8's method: 4× CPU throttle; FP_PERF_RUNS=1, three rounds
interleaved 11b → 12 → 13; `FP_DIST=<build>`), quiet machine. Means of three; 5 s windows from 12:40 (≈280 frames at
60 fps):

| | frames > 20 ms | vsyncs missed | JS / frame |
|---|---|---|---|
| 1024×768, service 4× — 11b | 77 | 103 | 4.2 ms |
| 1024×768, service 4× — R12 | 82 | 111 | 4.8 ms |
| 1024×768, service 4× — **R13** | **65** | **85** | 4.1 ms |
| 390×844, service 4× — 11b | 59 | 72 | 2.4 ms |
| 390×844, service 4× — R12 | 71 | 87 | 3.2 ms |
| 390×844, service 4× — **R13** | **59** | **76** | 3.5 ms |
| 1024×768, service 1× — 11b / R12 / **R13** | 30 / 21 / **13** | 34 / 25 / **14** | |
| 390×844, service 1× — 11b / R12 / **R13** | 27 / 34 / **19** | 30 / 37 / **20** | |

So 4× is back to Round 11b's level (1024: better; 390: equal), and 1× is better than both. Single runs swing ±25%
(one R13 1024 run had 86): compare means or the bench. (Earlier in the round, with five other builders on this 2-core
machine at load 11–29, all three builds saturated at the 4× throttle and only a 3× throttle separated them — same
order: R13 ≤ 11b < R12.) Unthrottled, the playtest below saw 0 frames over 20 ms in every window.

**Bundle**: main `index` 165.64 → 167.57 kB (+1.9: the slow-frame watch, the toast link, the Settings opener); the
lazy `RestaurantView` chunk 42.18 → 46.83 kB; `SettingsBody` 6.39 kB; main CSS 145.56 → 146.20 kB.

### Paused frame, before and after (Animations on)

`perf-floor.mjs --bench --shots` draws two fixed states (`still(200)`: 14:50 at 4×; `still(40)`) at a fixed time on
both builds; `scratchpad/shots/r13/A/bench-{r12,new}/` and the ×4-amplified differences `bench-diff-*.png`,
`zoom-compare-lunch.png`. Mean difference 0.09–0.12 / 255 per channel; 0.35–0.5% of pixels differ by more than 8, 0.04–0.08% by more than 32; the differing pixels are anti-aliased edges: name tags and
badges a fraction of a pixel apart (snapped to device pixels, as the sprites always were), the ticket cards' tilt
(quantised), table rims (a disc drawn over its own cached copy). Side by side at 3× nothing reads differently.

### Easing off on a struggling device (`lib/floorLoad.ts`, `screens/Service.tsx`)

Service feeds every rAF time to `createFloorLoad()`. If more than 30% of the last 90 frames took over 20 ms, for 3 s on
end, the floor switches to `juice: "lite"` for the rest of that service: one steam wisp instead of three, no sizzle,
no steam on the pass, no breathing. Movement, the queue, the paid coin, the five-star glow and every number are as
before; the sim never knows (ticks follow elapsed time, not frames). Paused time, an open sheet, reduced motion and
gaps over 250 ms (a tab switch) don't count. It doesn't switch back mid-service (no flicker); the next service starts
full. The first time on a device, a toast says so — "This device was struggling to keep up, so the floor's small
effects are eased off for now. Animations in Settings turns them off altogether." — with a **Settings** button that
opens the sheet with the Animations switch focused (`openSettingsAt("animations")` in `components/Settings.tsx`: an
`fp:open-settings` event the header's gear answers; with no gear mounted it clicks the Settings button and focuses
the row). A toast with a link stays 9 s. Remembered in localStorage `full-plate:floor-eased-note` (try/catch: blocked
storage just says it again next time). No new Settings row: Animations off already removes all of it.

### One stacking scale (R12.11 item 4; `theme.css`, the marked block at the end)

`--z-raised 1 · --z-onboard 3 · --z-dock 6 · --z-tabbar 8 · --z-header 10 · --z-tip 30 · --z-popover 40 · --z-modal 50 ·
--z-toast 60 · --z-tip-phone 70`, and the rules that had numbers now use them. The rule: the page's own bars sit low;
the header — and therefore everything that opens from it (glossary tips in the header, a phone's tip card along the
bottom, Settings, the save mark, B's ⋯ sheet) — sits above them; then floating bits, the dialog backdrop, the toast.
Before, the header was 5 and the dock 6, so a header tip card on a phone went under the dock and the tab bar; R12
patched only "a header dialog is open". `phone.css` and `visit.css` keep their numbers (B's and G's files; they
match the scale: 8, 60, 70, 40) — switch them to the tokens when next in there. Checked at all five probe viewports:
a fixed box inside the header is on top at the dock's button and the tab bar (playtest below).

### The probe and what's behind a modal (R12-F8; `scripts/probe.mjs`)

With a modal open (`aria-modal="true"` on its backdrop) only the top modal is measured; the page behind it — and
anything `inert` or `aria-hidden` — counts for no target, text, contrast or term. Re-baselined (`scripts/probe-baseline.json`), every change explained by
re-running the Round 12 probe on the same build: **targets<44 / term −83 per run (−84 on 390×844)** = the Menu tab's
71 terms behind the invent sheet + 8 behind the board meeting + 3 behind the fork card + 1 behind the brand kit;
**targets<24 −79**; **contrast −2 (−3 on phones)**: the dimmed ★ behind the shift-scorecard and career-evening dialogs;
**underBar −1/−2**: bars behind modals.

The same commit fixes how canvas text is measured (`harness.mjs canvasProbe`, shared with the type audit): text drawn
into an offscreen surface (a cached layer, a stamp) is now recorded where it is blitted, at every scale on the way.
It used to be assumed 1:1 at the page's dpr, which missed a floor canvas the phone layout shrinks (to 12.9 px) and would
have missed every stamp. **canvasText<13 on phones +19 to +31** — measured the same on the Round 12 build with the
fixed probe (129 / 86 there vs 117–141 / 70–92 here): a correction, not a change in the floor. Phone live floors move
±12 run to run on that metric, so it gets a slack of 20 (as contrastLive has 3). The header's new z-index moved no
count (per-screen diff: only the live `21-service-4x` frame differs, both ways, as in R12).

### Probe and audits in CI (`.github/workflows/ui-checks.yml`)

On every pull request and push to master: frozen install, build, Playwright 1.63.0 (exact, `--ignore-scripts`, outside
the workspace so the lockfile is untouched; the harness finds it via `PLAYWRIGHT_PATH`) with its Chromium, then
`probe`, `audit`, `audit:large`; the probe's report and screenshots are uploaded if it fails. `permissions: {}` with
`contents: read` for the one job; every action SHA-pinned with its tag; the pipeline test covers it. **Not blocking**:
`pages.yml` doesn't wait for it. To make it blocking once it has run green: require the `ui-checks` status check in
the branch protection rule for master (Settings › Branches); to gate the deploy too, move the job into `pages.yml`
and add `needs: ui-checks` to `build`.

### Left out, and why

- **Dirty-rect drawing.** At 4× nearly every region of the floor changes every frame (walkers, steam, the ticket
  sway, patience rings), so tracking dirty rectangles would cost more than the one full blit of the cached scene
  (0.2 ms unthrottled).
- **A second canvas for the static scene.** In software compositing, a transparent live canvas over an opaque one is
  composited every frame anyway, and the live one then needs a full clear — no saving over one blit.
- **The DOM side of the service screen** (React re-rendering the panel each tick, the ticker slide-ins, the rush tint):
  the traces show it costs about the same as Round 11b's, so it isn't the regression; it is the next place to look.
- **handson's SpriteCache** (the hands-on kitchen) still uses canvases and clear-all-at-400: C's package this round.
- **Glow bands and patience rings** as stamps: measured slower than the strokes.
- A Settings switch for the easing-off: Animations already turns everything off, and on a device that isn't
  struggling it never engages.

### Checks

- Tests: workspace 1,368 → **1,390** (game 640 → 662: `round13.perf.test.tsx` 18, the pipeline test +4; nothing
  deleted). `round11.fit.test.tsx` gets an `afterAll` that awaits Service's lazy imports: on a busy machine they could
  land after vitest tore the environment down (EnvironmentTeardownError, failing `pnpm -r test`; reproduced on master).
  Typecheck clean.
- Headless balance, 200 seeds × 365 days, normal: typical 90.0 % / cheap 68.0 % / nohire 0 % (no sim file touched).
- Type audit normal and Bigger: 129 screens each, 0 text under 13 px (DOM and canvas), 0 errors, within baseline.
- Probe: re-baselined as above; a fresh run on the final build (quiet machine) is **within the new baseline** (phone canvasText 112 / 77 / 117 / 72 against 117 / 70 / 113 / 72 + slack 20).
- Playtest (built dist under `vite preview` on 127.0.0.1, Chromium, touch, quiet machine; shots in
  `scratchpad/shots/r13/A/`): owner save, days 1–2 at 4× at 1024×768 and 390×844, `?perf=1`, three 5 s windows per
  service (12:20, 15:40, 19:00): median 16.7 ms, p95 16.7–16.8, **0 frames over 20 ms in all twelve windows**, juice
  stayed "full"; evenings and next mornings reached (`01`–`14`). Fallback: an 8× CPU throttle at 1× → "lite" after
  8.5 s, the toast with its Settings button (`15-fallback-toast`), tapped → the sheet open with the Animations switch
  focused (`16-…`); after a reload the note key is set. Stacking at all five probe viewports, Round 12 vs 13
  (`22-…`–`31-…`; `old/` holds the first, loaded-machine playtest): a fixed box inside the header was under the action dock (and the phone tab bar) on Round 12
  everywhere, on top on Round 13 everywhere. 0 page errors, 0 console errors.
- Seen in passing, not mine: on a 390×844 phone the incident toast over the floor is very narrow (one or two words a
  line, `old/12-390x844-day2-mid-service`) — `.toast-region--stage` max-width with the phone floor; B's phone pass.

## Round 13 — E: hardening and touch

Nothing new to look at, by design: the same screens, harder to break and easier to hit with a finger.

### What changed on screen

- **Glossary words are finger-sized.** Every `.term` has an invisible hit area at least 44 × 44 px, centred on the word
  and never smaller than it (theme.css `.term::before`: `left/right/top/bottom: min(0px, calc(50% - 22px))`, absolutely
  positioned, so no layout moves and nothing is drawn). A tap 8 px under "margin" on the Menu now opens its tip. Inline
  words sit on ~20 px lines, so two words' areas can overlap and one can lie over a neighbouring button:
  `lib/termTap.ts` (one capture-phase click listener, installed from `main.tsx`) gives a tap that reached a word only
  through its hit area to a real control whose own box is under the finger first, else to the **nearest** word whose
  area contains the point (distance to each word's own box), so two close words split the gap. A tap on the word itself
  is untouched. Words inside a control (a button's label, `inButton`, a `<label>`) have no hit area: the control is the
  target there.
- **Settings' choice rows have names again.** `aria-labelledby="set-Text size"` named nothing (an id list splits on
  spaces): "Text size", "Service starts at" and "Underline words I can tap" are now named radiogroups (the playtest
  found it; `SettingsBody.tsx`, the `Choice` row only).
- With storage blocked the game plays for the visit (below); the save mark already said **Not saved**.

### Content-Security-Policy (red-team S12)

The GitHub Pages build carries a `<meta http-equiv="Content-Security-Policy">` straight after `<meta charset>`:

`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:;
connect-src 'self'; media-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'`

- The build emits no inline script and no inline style; nothing calls eval or `new Function`; React's `style={…}` goes
  through the CSSOM, which a policy doesn't govern. `img-src data: blob:` is the favicon, the brand logo (data: SVG),
  the postcard preview (data: PNG) and the save/postcard downloads (blob:). `font-src data:` is Vite inlining the
  smallest @fontsource subsets (< 4 kB) into the stylesheet: the first playtest under the policy showed four of them
  blocked, so the test now checks every `url()` in the built CSS against the policy. `frame-ancestors` is ignored in a
  meta policy, so it isn't listed.
- **Where:** `src/csp.config.ts` (the policy and why each source is there), `vite.config.ts` (a build-only plugin
  that injects it when `FP_TARGET=pages`), `.github/workflows/pages.yml` (sets `FP_TARGET: pages` on the build step).
- **Not in the artifact build.** claude.ai serves the page inside its own document and gives it `window.claude`; the
  capability modules arrive later, from the platform, and the frame already runs under the host's own policy. A meta
  `script-src`/`connect-src 'self'` would govern those loads too, and the real host can't be exercised from here (the
  Playwright mock installs itself with `addInitScript`/`exposeBinding`, which a page's CSP never sees, so a pass with
  the mock proves nothing about the host). So the plain `pnpm build`, which the artifact is published from, carries no
  CSP. A forgotten flag costs the Pages copy its policy; it can't break the artifact.
- `round13.csp.test.ts` runs a real `vite build` with `FP_TARGET=pages` and checks: exactly one policy meta; every
  `<script>` has a `./assets/` src and no body; no `<style>`, no `style=""`, no inline handler; every src/href is in
  `./assets/` (or the data: favicon); no chunk has eval / `new Function` / WebSocket / EventSource / XHR; every CSS
  `url()` is a local file or a data: URL of a kind the policy admits.

### localStorage namespaced by path (S12)

- `lib/storage.ts`: every read and write goes through `deviceStorage()` (null when localStorage throws: the save store
  keeps its slots in memory) or `prefsStorage()` (falls back to one in-memory store for the visit). Keys are prefixed
  with the page's first path segment — `full-plate/full-plate:settings:v1` on `<owner>.github.io/full-plate/` — so a
  second copy of the game (or anything else using `full-plate:` keys) at another path of the same Pages origin can't
  overwrite this one's saves. At the root of an origin (`vite preview`, the tests, a custom domain) the scope is empty
  and the keys are exactly what they were, so the harness, probe and audit are unchanged.
- **Migration:** the first time a scoped page opens, every un-scoped `full-plate:` key moves under the scope (copied,
  then the old key removed only when the copy landed; a key the scope already has wins). A copy that runs out of room
  leaves that key where it was and the migration tries again next visit; a marker (`full-plate:ns-migrated:v1`) makes
  it once. Keys that aren't ours are never touched.
- This stops collisions, not reading: any page on the same origin can still read any key (the browser's rule). The
  saves hold no secrets; the account copy lives in claude.ai.
- Callers moved to it: settings, onboarding flags (`onboardFlags.ts`, and the one line in `HandsOnShift.tsx` that hands
  storage to the onboarding), the challenge's bests and run, the co-op host flag (`flag.ts`, `hostFlag.ts`), the menu
  view, the visit nickname, the social record (`share.ts`), the dev flag (`perfMeter.ts`), and both save layers
  (`save.ts`, `saveStore.ts`). The account mirror still sees plain flag names (`full-plate:onboard:v1:…`), so flags
  follow the player across hosts.

### Storage blocked (Safari private mode, blocked site data)

Every screen works for the visit: the challenge starts and carries on after going back to the title, Settings change
and stick, onboarding flags, the co-op host flag and challenge bests read back from memory, a new game plays, and
**Save to a file** still downloads. `round13.hardening.test.tsx` runs the app shell with a `localStorage` getter that
throws; the playtest does the same in Chromium.

### G14: SET_OWNER_PROFILE

sim-core takes it once, in planning, before the restaurant's first service (`history` empty, no profile yet): the
moment the career handover (`pathEngine.applyOwnerProfile`, the only caller) opens the player's own place. Every later
call is refused. No other command changes; corpus, saves and balance unchanged. Tests: `round3.hooks.test.ts` (once,
then refused; refused after a night) and `round13.hardening.test.tsx` (the handover through the reducer still sets
it; a second call and a screen's command don't).

### Share/visit fuzzing

`round13.shareFuzz.test.tsx`: the red-team save fuzzer's payloads (`scratchpad/redteam/sec/mkfiles.mjs`: an HTML /
script / bidi name, an object for a name, an object for the staff list, a 300,000-character name, a day as a string)
aimed at the snapshot, plus `__proto__` keys, unknown ids, 5,000-deep nesting, 200,000-entry lists and non-finite
numbers, then 200 seeded random mutations and 200 hostile reviews. Nothing throws; every accepted snapshot is clean
(no unsafe character, finite numbers, plain prototypes), capped, known-ids-only and idempotent; `openShare` hands the
screen only a checked snapshot; `VisitRoom` draws 40 of them with no script/iframe/handler/unexpected image and no
unsafe character in text or attributes. Two fixes in `checkSnapshot`: decor keeps only the room's real slots (an own
`__proto__` key from `JSON.parse` set the object's prototype) and lists are hole-filled (`Array.from`).

### Left out, and why

- A CSP on the artifact build (above). If the host ever documents that a page's own meta policy is safe alongside its
  runtime, the flag can default on.
- Reading protection for the shared Pages origin: impossible client-side; a custom domain per project is the real fix.
- Terms inside buttons stay small sub-targets (the button around them is the target; the probe still counts them).

### Checks (built dist)

- Main JS 165.64 → **168.34 kB** (+2.7: `lib/storage.ts` and `lib/termTap.ts`, both needed before first paint); main
  CSS 145.56 → 145.89 kB (the hit-area rule). Every other chunk within ±60 bytes. `csp.config.ts` is build-time only.
- Tests 1,368 → **1,389** (+1 sim-core `round3.hooks`; +11 `round13.hardening`, +3 `round13.csp`, +6
  `round13.shareFuzz`). One untouched sim-empire test (`franchise-fast outgrows…`, 6 headless years) hit the 60 s
  timeout in the recursive run at load average ~25 and passed alone (48 s) and in its package's own run. Headless at 200 seeds: typical **90.0** / cheap **68.0** / nohire **0**.
- Probe: glossary targets under 44 px fell from 400–470 per run to **18** in every run (the words inside buttons:
  "Footfall" on the lease cards, "86" on Service's 86 buttons, "HQ" in the Empire's money row). Baseline lowered for
  `targets<44`, `targets<24` and `term` only. Not lowered, and not this branch's: `canvasText<13` on the phone runs
  and `covered` on `768x1024-large` read above the baseline in this run (844×390 normal 64 vs 51; 390×844 Bigger 95
  vs 82; 768×1024 Bigger covered 36 vs 31). All of it is live-frame canvas labels (`20-service`, `21-service-4x`,
  `61-watch-shift`, `62a-onboarding`) and the speed buttons on the live 4× frame (the R12 review's note); `master`
  (`7e5ad5a`) built and probed on the same machine at the same time read 93 / 57 / 100 / 65 on the phone runs (load
  average 16–27: six builders). No `termsHidden`, `termsWiden` or `overflowScreens` from the hit areas.
- Type audit, Normal and Bigger: 43 screens per run, 0 DOM and 0 canvas text < 13 px, 0 errors, within baseline.
- `pnpm audit`: no known vulnerabilities. Dependabot config parses and still lists both ecosystems; the six action
  pins after the merged bump resolve to their tags (`git ls-remote`).
- Playtest (`scratchpad/r13e/play.mjs`; shots `scratchpad/shots/r13/E/`), the Pages build under `vite preview` at
  1024×768 with touch, plain and with `mockClaude.mjs`: the policy meta is there and an injected inline script is
  blocked (a positive control); new game → starter menu → a tap 8 px under "margin" opens its tip → service → evening
  → postcard (PNG) → day 2 → Save to a file → Load a save file lists it; **0 CSP violations, 0 page/console errors**
  in both. A lab paragraph (the real stylesheet and listener) with two words on 30 px lines 12 px apart: a tap 3 px
  under the upper goes to the upper, 3 px over the lower to the lower, 14 px above the upper (hit area only) to the
  upper; a tap on a button's edge 4 px from a word presses the button. Migration on one origin (a static server at `/`,
  `/full-plate/`, `/other-game/`): a game made at the root (old key layout) is offered and continues at
  `/full-plate/`, all keys now scoped; `/other-game/` sees nothing. Blocked storage (a throwing `localStorage`): a new
  game plays, the mark says Not saved, Settings › Bigger applies, Save to a file downloads; 0 errors.

## Round 13 — B: phone, beyond CSS

The four "not fixable in CSS" items from `docs/PHONE-AUDIT.md`, plus the header "⋯" sheet and the service panel
collapse. Upright = `PHONE_QUERY` (≤ 480 px wide), sideways = `PHONE_LANDSCAPE_QUERY`; desktop and tablet render exactly
as before (every new branch is behind `usePhone` / `usePhoneNarrow` in `lib/layout.ts`, and jsdom/tests see a desktop).
Tests: `round13.phone.test.tsx` (14).

### On screen

- **Header "⋯" sheet** (phones, both ways up; `components/StatusBar.tsx`). The header keeps the name, `Day N` + date,
  and the cash (or a career player's savings). Everything else is behind one 48 px **⋯** button: yesterday's trend and
  the bank chip, Popularity / Prestige (or rung, Reputation, Mood), the loan, the save mark (with its word), the
  difficulty pill, **Sound on/off** (a switch; volumes stay in Settings), **Words** (the glossary sheet) and **Settings**.
  It is a disclosure that drops under the header (`aria-expanded`, `aria-controls`), not a modal: Settings and the save
  mark open their own sheets from inside it, so it stays mounted while they're up. Escape or a tap outside closes it
  (not while one of those sheets is open) and focus goes back to ⋯. When the bank chip is showing, ⋯ carries a red dot
  and its name says "the bank is waiting". Upright the header is two short rows; sideways one row.
- **Service panel as a bottom sheet** (upright; `screens/Service.tsx` `SheetHandle`, `SheetBody`). The floor gets the
  screen; the panel is a sheet with three heights:
  - **peek** — the grab handle, the one most urgent thing, and the speed deck. The urgent thing is the newest problem
    ("⚠ A plate came back · Decide": opens the sheet half-way and focuses the card's first choice), else "You're
    covering the kitchen…", else the clock, the rush chip and served / walked-out. A compact **Skip** (named "Skip to
    evening") sits beside it. On a career watch the watch card (Play my shift / Skip to end of shift) is the urgent thing.
  - **half** (56 % of the screen) and **full** (all but 40 px) — the rest of the panel, scrolling inside the sheet.
  The handle is a button: tap/Enter/Space steps peek → half → full → peek; ↑/↓, Page Up/Down, Home/End pick a height;
  a finger drags it (one step per 56 px). The body is `hidden` at peek, so it is out of the Tab order and the reading
  order. The height is remembered per device (`localStorage` `full-plate:service-sheet:v1`; a private window just forgets).
  The floor stops above the peek (`--servsheet-peek`, measured, so Bigger text and the watch card fit).
- **Floor camera, upright** (`lib/floorCamera.ts`, lazy, 2.7 kB). The room is laid out 340 px wide
  (`canvas/layout.ts PHONE_FLOOR`, `phoneFloorSize`) and drawn at the scroller's width (≈ 1.1× on a 390 phone), with
  `RenderOptions.density = "phone"`: two tables a row at most, tables 0.25 × cell (was 0.21), people 8–12 px (was 5–10), a
  shorter pass so the "No server" sign has room. A room with more tables than fit is taller than the screen and scrolls.
  Touch: one finger pans, two pinch (1–2.5×), double-tap zooms to 2× and back. Trackpad pinch (ctrl+wheel) zooms; a plain
  wheel scrolls. **+ / − / reset** buttons (44 px) sit on the floor's right edge; keys `+`, `−`, `0` during service.
  A tap that ends a drag doesn't select a table. Every canvas label is ≥ 13 CSS px (probe: 88 → 0 upright).
- **Menu matrix as a list** (upright; `screens/planning/MenuMatrixList.tsx`, inside the matrix's lazy chunk). Four
  groups in the order Stars, Plough-horses, Puzzles, Dogs — the same names (glossary terms), colours and tips as the
  chart — each dish ranked by what it made over the last 7 days, then plates sold. A row (52 px) shows rank, name,
  "N sold · £x a plate"; tapping it opens its numbers (sold, price, food cost a plate, margin a plate, made this week,
  "New: judged after 7 days" when it is). Sideways and larger keep the chart.
- **Maps** (`screens/paths/mapParts.tsx useMapGestures`, `ZoomFrame`; `WorldMap.tsx`). One gesture hook for both maps:
  touch drag / pinch / double-tap, trackpad pinch (ctrl+wheel) and two-finger scroll (pans a zoomed map), mouse drag and
  wheel (a wheel notch zooms; at a clamp the page scrolls on), and keys while focus is on a pin or a map button (arrows
  pan 60 px, `+` / `−`, `0` resets). The world map keeps its + / − / Reset buttons and minimap. The **city boards**
  (the Empire's city map and the Stars map) are wrapped in `ZoomFrame`: at 1× nothing moves or clips; zoomed (to 3×)
  the board is scaled and clipped, and Enlarge / Shrink / "Back to the whole of …" buttons sit under it. **Pins
  de-overlap**: `quietLabels` drops a city's name when it would sit on another name or pin at this zoom and frame size
  (most important kept first: the picked city and HQ always, then most shops, then entered); the pin stays, the name
  shows on hover/focus/pick, and comes back as you zoom in (a 358 px world map: 6 names dropped at 1×, 0 at 3.3×).
- **Round 12 cards** checked at 390 × 844 and 844 × 390 (gossip ticker, brand card + kit, cookbook, invent sheet,
  rival, regulars card + book, Friends, postcard): no sideways scroll, no text under 13 px. Two fixes in `phone.css`:
  the Stars map's two-column layout left the city board 64 px wide upright (now one column), and the Decorate preview
  bleeds into its panel's padding so its canvas is ≥ 320 px (its table numbers drew at 11 px).

### Where the code lives (and who else might touch it)

| File | What changed |
| --- | --- |
| `components/StatusBar.tsx` | phone branch + `useMoreSheet` + `SoundSwitch`; the desktop JSX is the same pieces in the same order |
| `screens/Service.tsx` | sheet state, `SheetHandle`, `SheetBody`, the peek; the canvas sits in a `.service__floor` scroller (inline `position:absolute; inset:0`, so desktop is unchanged); the floor camera wiring; desktop `fit` now measures that box (the canvas was laid out 2–3 px wider than it was shown, so sideways labels drew at 12.9 px) |
| `canvas/layout.ts` | `FloorDensity`, `PHONE_FLOOR`, `phoneFloorSize`, `layoutKey`; `computeLayout(…, density)` (desktop numbers unchanged) |
| `canvas/RestaurantView.ts` | **only** `RenderOptions.density` and passing it to `computeLayout` / the layout key (A owns the rest) |
| `lib/floorCamera.ts`, `screens/planning/MenuMatrixList.tsx` | new |
| `screens/planning/MenuMatrixPanel.tsx`, `screens/paths/mapParts.tsx`, `WorldMap.tsx`, `map.css` | as above |
| `lib/layout.ts` | `PHONE_ANY_QUERY`, `usePhone`, `usePhoneNarrow` |
| `phone.css` | one marked "Round 13 — B" section at the end of each block |
| `scripts/lib/harness.mjs` | two lines: open ⋯ before the walk's Settings and save-mark clicks (A's file) |

### Settings, motion, sound

No new Settings row: the sheet's height and the floor's zoom are layout, not preferences (the height is remembered,
the zoom resets each service). Nothing animates (the sheet snaps between heights, zoom follows the fingers), so there is
nothing for reduced motion to turn off. The ⋯ sheet's Sound switch is the existing Settings › Sound.

### Left out, and why

- **The zoomed floor is a little soft**: the view caps its pixel ratio at 2 (A's renderer), so at 2.5× the backing
  store is upscaled. Lifting the cap for the phone camera is a renderer change for A.
- **Sideways floor** keeps the desktop layout (it is 490 × 314 and now draws 1:1); no camera sideways.
- **The hands-on kitchen** on a phone is C's.
- **A dragged sheet doesn't follow the finger** pixel by pixel — it snaps a height per 56 px. Simple and readable.
- The "No server: you're serving!" sign can still clip at the floor's right edge sideways (it is drawn at the pass's
  end by the renderer).

### Checks (built dist)

- **Main JS 165.64 → 173.91 kB** (budget 200): the ⋯ sheet and the service sheet live in StatusBar/Service, which
  are first-paint code. New lazy chunks: `floorCamera` 2.70 kB, `layout` 2.02 kB (canvas/layout.ts, now shared by the
  view and the camera); `MenuMatrixPanel` 4.16 → 6.96 kB (the list), `mapParts` 9.93 → 14.81 kB JS + its CSS (the
  gesture hook and ZoomFrame); `RestaurantView` 42.18 → 40.68 kB (layout moved out); `EmpireTab` 49.21 → 49.19 kB.
- Tests 1,368 → **1,382** (+14, `round13.phone.test.tsx`); typecheck clean. Type audit Normal and Bigger: 129 screens
  each, 0 text < 13 px (DOM and canvas), 0 errors, within baseline.
- **Probe** (all ten runs; only the four phone rows of `probe-baseline.json` rewritten — every tablet/desktop number came
  in at or under its baseline: underBar −1 to −2, contrastLive 2 → 0, the rest equal):

  | run | targets < 44 (all terms) | text < 13 | canvasText < 13 | contrast | covered | underBar |
  | --- | --- | --- | --- | --- | --- | --- |
  | 390×844 Normal | 404 → 382 | 7 → **0** | 88 → **0** | 4 → 3 | 0 → 0 | 36 → 35 |
  | 844×390 Normal | 468 → 464 | 0 | 51 → **0** | 5 | 0 | 21 |
  | 390×844 Bigger | 400 → 378 | 7 → **0** | 82 → **0** | 5 → 3 | 0 | 33 → 36 |
  | 844×390 Bigger | 467 → 463 | 0 | 52 → **0** | 5 | 0 | 10 → 12 |

  Why: terms fall on service (7 → 0: the 86 and Comp words sit in the sheet's body, hidden at peek) and the career
  screens (the rung term is in the closed ⋯ sheet); text < 13 was the matrix chart; canvas text was the floor drawn at 0.85–0.99 of
  its layout width (upright and sideways) and the Decorate preview (274 px); contrast −1/−2 are the header's star/dot
  glyphs now inside the closed ⋯ sheet. underBar moves +1…+3 on the Bigger phone runs because a shorter header changes
  what sits under the dock at the probe's scroll position (brand-kit shape buttons, Staff tips) — all reachable by
  scrolling, as before. Screens unchanged (44 / 43). The walk opens ⋯ before Settings and the save mark (harness.mjs).
- Headless (real pack, 200 seeds): typical **90.0 %**, cheap **68.0 %**, nohire **0 %** — unchanged (no sim package touched).
- **Playtest** (built dist, `vite preview` on 127.0.0.1, Playwright's iPhone 14 flags, taps only via CDP touch; shots
  and contact sheet `scratchpad/shots/r13/B/`, `00-contact-playtest.png`): title → New game → Owner → lease ("Pocket
  Bistro") → day 1 planning (no sideways scroll) → ⋯ open, Sound off/on, Escape closes → Restaurant › Edit brand → logo
  → Save brand → Menu: five dishes added, Invent a dish ("Midnight toastie", three ingredients) → Put it on the menu →
  matrix list → Open for service: peek 174 px; tap a table; pinch 80 → 200 px → 2.5×; drag pans; double-tap → 1×,
  again → 2×; + → 2.5×; reset → 1×; handle dragged up 70 px → half, again → full; ↓ → half; Home → peek; 4× →
  Skip → evening → Postcard → Next day → day 2 the same → evening. Turned sideways (844×390): planning, ⋯ sheet,
  service side by side, Skip, evening — no sideways scroll. Empire save upright: world map (6 names dropped at 1×),
  pinch → 3.3× (0 dropped), drag, keys on a pin (0 → 1×, + → 1.4×), double-tap on the sea → 2.56×, Harbourton city
  board pinch → 2.67×, "Back to the whole" → 1×; Stars save: city board double-tap → 2×. **0 page errors.**

## Round 13 — C: the hands-on shift on a phone, and uniforms in the kitchen

The hands-on shift (cook or serve yourself) was letterboxed into ~450×200 px on a phone held sideways and blocked by
"Turn your phone sideways" upright. **Presentation only**: no rule, timing, scoring or RNG change in `packages/handson`
or any sim; `handson/test/r13.phone.test.ts` pins the hint-following bot's score for a fixed seed (chef 437 / server
361 / bar 647 points, taken on master `7e5ad5a` before any change) and re-checks it while drawing every 6th frame at
the desktop, sideways and upright views.

**On screen.** The shift picks one of three layouts from phone.css's two queries (`screens/handsonPhone.ts`):
- **desk** (laptop, tablet): as before — bar on top, the 80 px canvas header, USE/Drop over the stage on touch.
- **sideways** (844×390, 932×430): no header or bar. The canvas fills the height between two thumb columns: `?`,
  Pause, Skip (icon over a 13 px word, 60×52) and Drop (60 px) on the left; Office (jump-in) and USE (76 px) on the right.
  The canvas header becomes a **52 px ticket strip** (`HandsOnView.compact`): 104 px slips (TABLE n, "+2" more dishes, the
  first dish with its status dot, whose band, the wait bar; a sous/helper pill sits on the dish line) and a slim score box
  (points · plates · time or clock). Tiles go 13 → 22 px at 844×390 (25 px at 932×430): the whole kitchen, no camera.
- **upright** (after "Play it upright anyway"): a slim bar (kicker, clock, ?, Pause, Skip), the kitchen with a
  **following camera** (`HandsOnView.follow`: tiles sized by the height, ~26 px; the kitchen pans with her, clamped at its
  edges; the scene layer is cached at the kitchen's own size so walking never rebuilds it), and underneath a **drag pad**
  (a floating stick, "Drag to walk"), Drop and USE. The turn card's copy now says upright works too.
- One React tree for all three (the side columns and the controls row are empty slots elsewhere), so turning the phone
  mid-shift keeps the same canvas and stage — the frame loop and its ResizeObserver hold them (tested).
- Side columns and the controls row pad with `env(safe-area-inset-*)`. `index.html` has no `viewport-fit=cover` (E's
  file), so today Safari letterboxes the notch itself and the insets are 0; with `cover` the columns widen by the inset.

**Touch feel.** Drag anywhere on the canvas to steer (`lib/touchControl.ts dragStick`: 14 px before a tap becomes a
drag, then a quarter to full speed by 56 px, direction exact); a press that was USE (at her station, or during a verb)
stays a press. Tap targets round a station are 56 px on a phone (`hitSlop`, 44 elsewhere). During a shift `html.fp-handson`
stops rubber-banding, the stage/columns/controls are `touch-action: none`, no text selection, no long-press callout or
context menu (hold to cook is a long press), and iOS `gesturestart` (pinch) is cancelled. **Buzz**: `lib/haptics.ts`,
`navigator.vibrate` 8 ms on USE, 18 ms when a plate/serve/payment lands, a double buzz on a drop — only with
Settings › Sound on and the new Settings › "Buzz when you cook or serve" (shown only where the browser can vibrate:
Android; iPhone Safari has no vibrate API). The canvas now also stills under Settings › Animations off (it followed
only prefers-reduced-motion).

**Uniforms.** `HandsOnView.dress(role, look)`: every staff sprite (her, colleagues, the sous chef, the helper) goes
through R12-B's `brandLook` with the page's `canvasBrand()` — chefs keep whites and wear the colour as the neckerchief
(and apron, for the apron style); servers and bar wear the style in the uniform colour with the accent trim and cap.
Her gold "you" ring still marks her.

**How-to.** On a phone, three cards (`screens/HandsOnHowTo.tsx`) replace the R7 spotlight steps: Walk (tap or drag) ·
Do the job (where USE and Drop are, tap vs hold) · the role's goal (chef: the ticket rail and the pass, glossary terms
added: `pass`, `ticketRail`; server; bar). "1 of 3", Skip, "Start the shift"; the clock holds while it's up. Seen once per
role on the device, never again (`full-plate:onboard:v1:phone:<role>`, so the R9 account mirror carries it); `?` replays it.

**Code.** `handson/src/render.ts` (`compact`/`follow`/`hitSlop`/`dress`, `viewMetrics(view, focus)`, `railGeom`,
`drawStrip`, the shared `railGroups`/`slipAge`), `handson/src/touch.ts` (camera-aware rects, hit slop),
`game/src/screens/HandsOnShift.tsx` (layouts, drag, pad, buzz, dress, a dev-only `window.__fpHandsOn` for touch playtests),
`screens/handsonPhone.ts`, `screens/HandsOnHowTo.tsx`, `screens/handson-phone.css` (lazy chunk), `lib/haptics.ts`,
`lib/touchControl.ts`, `lib/settings.ts` (`haptics`), `components/SettingsBody.tsx` (one row), `components/RotateCard.tsx` (copy).

**Left out.** No camera sideways (the whole kitchen fits at 22 px); no pinch-zoom of the kitchen; the strip shows only the
first dish of a slip (the count says how many more); the desk layout's spotlight onboarding is unchanged; haptics do
nothing on an iPhone (no API); the R7 USE/Drop pad on a tablet is as it was.

## Round 13 — D: depth for what Round 12 added

The cookbook, the Empire and Stars paths, the regulars and the brand each get the next layer. Game-side only: no sim
package changed (headless typical / cheap / nohire unchanged). Tests: `round13.depth.test.tsx` (game, 17) and
`content/test/round13.cookbook.test.ts` (14).

### On screen

- **Menu › Your cookbook** (`screens/planning/CookbookStrip.tsx`): each card shows the plate, the name (a refined dish
  adds its suffix in italics and its line of prose), a "Version 2" pill for a later version, "your price", plates sold all time,
  and the older versions' sales ("Cottage pie royale v1: 34 sold"). Tools on every card (all 44 px):
  - **Edit** opens the invent sheet in edit mode (`InventDishSheet` `editing`): name, plate, price and ingredients; the
    course is fixed. The footer says what will happen: "Name, plate and price change straight away. Change an ingredient
    and it becomes a new version." / "New ingredients make version 2. The old recipe keeps its 34 sold as v1." and the
    button reads **Save recipe** / **Save as v2**. A price change on today's menu changes the menu too. A new version
    gets a new id (the sim sees a new dish, sales from zero); on today's menu it takes the old one's row at the same
    price (and stays "off today" if the old one was).
  - **Rest** takes it off today's menu and shelves it (dashed card, "Resting"); **Bring back** puts it back in the
    usable book (then **Add to menu**, at her house price).
  - **Delete** asks in the card: "Delete X for good? Old nights keep their numbers." **Delete** / **Keep it**; while it
    is on today's menu, the set menu, the brand formula or another shop's menu the card says "It's on today's menu: take
    it off there first." with **OK** (the reducer refuses too).
  - **←** / **→** move it earlier or later (display order only).
  - Refusals come back as the usual bad toast; a done edit as an info toast.
- **Empire › The brand › The formula**: under the presets, **On the formula now** (the dish names) and **Your recipes**
  with **Put it in** / **Take it out** per invented dish, its price at the formula's price level, and (locked formula) a
  note that a change costs every site some consistency (`<Term id="brandConsistency">`). `FormulaPicker.tsx`.
- **Stars › Refine a dish** (`RefineCard.tsx`, under the Test kitchen): "one a season · this is spring". With a head
  chef and an unrefined invented dish: three selects (dish, new name from 8 suffixes, a line for the menu from 10) a
  preview and **Refine it**; it says the dish will need one more point of skill (39 → 40). After: "This spring's refined
  dish: X, Director's Cut. Sam will look at another one in the summer." Seasons are the calendar's (Dec–Feb winter…),
  counted from day 0 (`lib/calendar.ts seasonOf`).
- **Guide envelope**: when a refined dish sold on a night an inspector came (from the season it was refined), a line
  under the verdict: "On Tue 12 Apr the inspector had the **Strawberry mess, Director's Cut**. “Slow-cooked, quickly
  admired.” Somebody wrote that down." (`refinedOnInspection`).
- **Regulars past day 400**: nothing new to see — the book, the gossip and the clipping now come from a memo
  (`PathMeta.voices`), so a beat from day 30 is still in the book on day 900.
- **Thank-you notes**: when a regular's last beat lands, the Evening's "Your regulars tonight" row adds "A note left on
  the table: “…” — Priya" and the Regulars book keeps it under their finished story.
- **Chapter card**: "Regular of the month: Priya Nair." with her face, job, how many moments that month and the latest
  line (`components/RegularOfMonth.tsx`, lazy; nothing when nobody's story moved).
- **Visit a friend**: the room wears the **owner's** awning and uniforms (R12-F7), from the share's brand fields, else
  the owner's name's default — never the visitor's.
- **Career › MyShift**: a read-only **The house brand** card (logo, name in the lettering, the kit's parts, "This is
  X's brand, and that's your uniform. You can design your own once you run the place.") — `components/HouseBrandCard.tsx`.
- **Empire world map**: the brand's logo on every pin with shops; **Stars map**: the group logo on her own restaurants
  (the rival keeps ⚔️). **Today's challenge**: the restaurant's logo and name in its lettering under the scenario line.

### Where the code lives

| File | What |
| --- | --- |
| `content/src/customDish.ts` | `cookbookOp` (edit / rest / delete / move / refine, pure; returns the menu commands), `liveDishes`, `olderVersions`, `versionName`, `housePrice`, `refineWords`, `isLive`; caps `CUSTOM_MAX_PER_GAME` (12 live) and `CUSTOM_MAX_RECORDS` (40). |
| `state/gameReducer.ts` | `{ type: "cookbook", op }` (planning only; syncs the pack first so a new version exists, applies the commands through the normal command path, and undoes everything if the sim refuses one), `{ type: "voicesMemo", memo }`, `cookbookUse` (today's menu, set menu, Empire formula, parked shops). |
| `state/paths.ts`, `saveCheck.ts`, `useSaves.ts` | `PathMeta.cookbookOrder`, `cookbookRev`, `voices` (VoicesMemo); record fields `price`, `resting`, `v`, `oldOf`, `deleted`, `refined`; every one typed and ranged in `metaSchema`, ≤ 12 live recipes, an `oldOf` must name a recipe in the book, unknown ids dropped from the order, the memo's tuples checked. The autosave key adds `cookbookRev`. |
| `lib/regulars.ts`, `lib/rival.ts`, `lib/voicesMemo.ts`, `lib/voicesMemoHook.ts` | `regularsFrom(seed, history, memo?)` resumes the fold from the memo (each finished beat now keeps the dish that sold that night); `clipFrom`; `memoFrom` (lazy); `useVoicesMemo` (main chunk, a few lines: after a day ends in an owner's game it imports the voices chunk and dispatches the memo; a save with none is backfilled once from what its history still holds). `thanksNote`, `regularOfMonth`. |
| Screens | `CookbookStrip`, `InventDishSheet` (edit mode), `FormulaPicker`, `RefineCard`, `GuideEnvelope`, `RegularOfMonth`, `HouseBrandCard`, `VisitRoom` (`visitBrand`, `visitLook`: `--awning` on the room + `RenderOptions.brand`), `Challenge` (`ChallengeBrand`), `WorldMap` / `StarsMap` (an optional `logo` prop each). |

### Rules

- **Deleted and old versions stay in the pack** (hidden): every dish id in the history, a parked shop's menu or an old
  review keeps resolving, and sim-core / sim-stars / sim-empire never meet an unknown id. Only the cookbook hides them.
- **The pack's order never changes** with the display order (reordering would change the order the sim iterates).
- **The franchise economics are untouched for anyone who doesn't press Put it in**: an Empire run with an invented
  dish in the cookbook but not in the formula is byte-identical to one without it for 30 days (tested); with it in the
  formula the run goes on through sim-empire's own `SET_FORMULA` (the presets' command) — no sim change was needed.
  New ingredients and delete are refused while a dish is in the formula, the set menu or a parked shop.
- **The refine** moves exactly one number (skill + 1); the name suffix and the blurb are text (tested field by field).
- No new motion and no sound, so no new Settings switch; the cards' tools have no transitions.

### Left out, and why

- **Changing the course** of a recipe: it would be a different dish in every number; invent a new one.
- **Purging deleted records**: they're cheap and keep every old id valid; the 40-record cap ("The cookbook's archive is
  full: delete an old version first") is far above what a player makes.
- **Floor names** (`floorNames`, Service.tsx is Builder B's this round) still fold the regulars without the memo:
  cosmetic, and past day 400 only the name on a table can differ.
- **Drag to reorder**: arrow buttons work with touch, keyboard and screen readers; a drag needs a second gesture code path.
- **A refined dish's name in the sim's own past reviews**: reviews already written keep the name they had.

### Checks (built dist)

- **Main JS 165.64 → 167.55 kB** (budget 200): the reducer's `cookbook` / `voicesMemo` cases and `cookbookUse`, the
  memo hook, the season helper, the prop threads and the new PathMeta types. Everything else is lazy. New chunks:
  `HouseBrandCard` 1.30, `RegularOfMonth` 1.06, `voicesMemo` 0.76, `rival` 3.11 (split out of `voices`), `refine.css`
  0.76. Changed: `content` 200.28 → 206.04 (cookbookOp and the refine pools), `CookbookStrip` 2.63 → 5.44 (+ css 4.34 →
  5.17), `InventDishSheet` 8.81 → 9.67, `EmpireTab` 49.21 → 51.48 (FormulaPicker, logo; it now loads the `brand` chunk
  with it), `StarsTab` 24.73 → 28.19 (RefineCard, logo), `GuideEnvelope` 3.02 → 3.81, `MyShift` 13.82 → 14.29,
  `Challenge` 6.21 → 6.81, `ChapterCard` 2.43 → 3.06, `EveningExtras` 2.89 → 3.31, `RegularsBook` 3.06 → 3.28,
  `regulars` 6.02 → 7.14, `voicesData` 56.62 → 58.73 (the notes), `VisitFriend` 43.54 → 43.88, `saveCheck` module
  3.54 → 4.54. Never import `lib/voicesMemo.ts` statically from main-chunk code.
- Tests 1,368 → **1,403** (content 91 → 105, game 640 → 661 incl. three new corpus files; nothing deleted). Under the
  shared machine's load sim-core's `pricing.balance` (120 s) and sim-empire's `board.test` (60 s) timed out once in
  the full run; each passed alone (no sim package is touched).
- Corpus: `r13-owner-cookbook-d8`, `r13-owner-memo-d450`, `r13-empire-formula-d30` (34 files, 0.86 MB).
- Type audit normal and Bigger: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- Probe: no baseline change. Two runs showed only the live `21-service-4x` frame differing (speed buttons under the
  canvas/status popup, 768 px in one run, 390 px in the other); a master `7e5ad5a` build probed on the same machine
  read 768-normal covered 33 and phone canvasText 92/61/92/63 (above the committed 88/51/82/52, machine load), and a
  rerun of this branch gave 768-normal covered 33. No new screens in the walk (the edits live inside existing cards).
- Headless balance unchanged: typical 180/200 (90.0 %), cheap 136/200 (68.0 %), nohire 0/200 (0 %).
- Playtest 1024×768 touch, built dist (shots `scratchpad/shots/r13/D/`, 20; 23 checks, 0 page errors): the cookbook
  save → invent "Lighthouse noodles" → rename + price → new ingredient ("Save as v2", v1 kept) → rest → delete refused
  on the menu → delete → move → reload keeps order and deletes (cookbook: no control < 44 px, no text < 13 px, no
  sideways scroll); Empire 30 days on with the pie in the formula (logos on pins, "Take it out", another day played);
  day-450 save: Marcus's day 2, 10 and 17 beats in the book, and the same save without a memo drops them; Stars:
  refine → "This spring's refined dish", group logo on the Stars map; Alice's navy brand shared → Bob's visit room
  awning #123c69 (his own page default #c4412b); challenge intro brand; MyShift house brand.

### Merge notes

Touched files others may also touch: `App.tsx` (one hook line, `onCookbook`, `cookbook` on GuideEnvelope, `memo` on
ChapterCard), `screens/Planning.tsx` and `MenuTab.tsx` (prop threads), `state/gameReducer.ts` (two actions +
`cookbookUse`), `state/paths.ts`, `state/saveCheck.ts` (schema lines + three checks — E hardens `state/*`),
`state/useSaves.ts` (`:${m.cookbookRev}` at the end of the key), `screens/paths/WorldMap.tsx` / `StarsMap.tsx` (one
optional `logo` prop and one element each — B's gesture files), `screens/paths/map.css` (block appended),
`screens/VisitRoom.tsx` (G's; `Room` gets `brand`), `screens/Challenge.tsx` + `challenge.css`, `ChapterCard.tsx`,
`screens/career/MyShift.tsx` + `career.css`, `components/voices.css`, the corpus `index.json` (three entries appended).

## Round 13 — F: a real-time co-op shift

Two friends in one hands-on service, live: the host cooks and the guest serves (or the reverse), each on their own
screen, over the artifact runtime's `room` capability. Round 12's code + nickname flow and its turn-based day are
unchanged and remain the fallback. Design, safety, the capability declaration and access levels: **COOP-NOTES
"Round 13 (F)"**.

### On screen

- **Host, planning** (the co-op panel, once a guest has joined and both pages can reach the room): "Play tonight's
  service live" with two toggles (**I cook, Sam serves** / **I serve, Sam cooks**) and **Go live tonight**. Armed, the
  panel says "Live tonight. You're cooking, Sam is serving. Open the doors when you're both ready." and whether Sam is
  in the room yet; **Not live tonight** takes it back. If only the guest's page can't, one line says so.
- **Host, service**: opening the doors puts the host on their station (the owner's "Jump in", so **Back to the
  office** and **Skip to close** are there as usual); the panel steps aside. On the stage: the guest drawn with the
  game's own sprite and a plum ring and name tag where they are, and, top right under the score box (over the office,
  nobody's station): "Sam is serving · link N ms", one amber line when something is up ("Sam has gone quiet: the team
  is covering the tables until they're back", "The link is slow (N ms), so Sam's taps arrive late" + **Finish on my
  own**), the guest's last emote for 4 s, and **Emote** (opens the six).
- **Guest**: when the host arms the night, the co-op screen shows "Live tonight: you're serving" (with **Play the
  turn-based day instead**); when the doors open the shift fills the window — the same hands-on screen the host has,
  in the guest's role, with the host drawn in the kitchen and the same HUD ("Alice is cooking · link N ms").
  "Skip to end of shift" leaves the shift (the team covers). At close: "Doors closed" with their own plates served /
  tables cleared / bills taken (or plates cooked / plate quality) and points, then **Back to the co-op day**, where
  Round 12's evening card has the restaurant's night.

### Where the code lives

| File | What |
| --- | --- |
| `lib/coop/realtime.ts` | the protocol, pure: snapshot codec (`encodeBase`/`decodeBase`, `encodeFloor`/`decodeFloor`, `skeletonOf`/`viewOf`), the guest's-input check (`checkResult`), session tags and room names, `LiveHost` / `LiveGuest` engines, presence spots |
| `lib/coop/room.ts` | `claude.use("room")` once (`getRoom`, null = absent), `joinLive` (named room + our own peer label) |
| `lib/coop/sha256.ts` | synchronous SHA-256 for tags and room names |
| `lib/coop/protocol.ts` | `HostDoc.live` (the lobby record: nonce, guest's role, ready/on/ended, day) and `GuestDoc.rt`, both coerced; `newNonce` |
| `lib/coop/flag.ts` (main chunk) | `setCoopRemote`/`useCoopRemote` (the host's live partner for App's HandsOnShift) and `tapReducer`/`coopTap` (the action log for the replay check) |
| `screens/CoopLive.tsx` (lazy chunk) | `HostLive` (room, engine, jump-in at doors-open, end + replay at close, the remote), `GuestLive` (room, engine, its own HandsOnShift), the HUD and the partner canvas |
| `screens/CoopShiftDock.tsx`, `CoopShiftGuest.tsx` | arming / joining (additions only) |
| `screens/HandsOnShift.tsx` | one optional `remote` prop: `onFrame(session)` after each step and `layer(stage)` over the stage (absent: unchanged) |
| `App.tsx` | the reducer wrapped by `tapReducer`; `remote` on HandsOnShift when set; the dock gets `live={{handsOn, jumpIn, sendResults}}` |
| `scripts/lib/mockClaude.mjs` | `createMockRoom`: room.d.ts's named rooms with latency, jitter (reordering), loss, topic rights, 4 KiB |
| `scripts/playtest-coop-live.mjs` | three whole live nights (0 ms; 150 ms + 20% loss; 400 ms + 20% loss), a blackout, emotes, the replay check, the no-room fallback |
| `__tests__/round13.live.test.ts`, `round13.live.screens.test.tsx`, `coopNet.ts` | protocol under loss, whole bot shifts + replay, strangers, the screens |

### Settings, motion, sound

The partner's walk bob and the smoothing between presence updates follow Settings › Animations and
`prefers-reduced-motion` (off: the partner snaps to each update, no bob). No sounds. Every control ≥ 44 px; HUD text
13 px (canvas name tag 13 px bold).

### Left out, and why

- **Reserving both a chef's rail and the server's pass at once**: `GameState.handsOn` holds one human role and the sim
  is untouched; co-op tells it "server" while a human serves (plates wait at the pass), so the human chef cooks
  alongside the AI cooks without a reserved rail. Needs a sim change (two hands-on roles).
- **Bar as a co-op role**: chef and server only (the two that make a loop: cook → pass → table).
- **Career mode co-op**: the panel is owner-only already (App mounts it `!career`).
- **Invented dishes on the guest's screen**: the guest draws dishes its own content knows; a ticket for a dish the
  host invented is left off the guest's rail (the host still cooks it).
- **Watching (a third friend)**: the room would carry it, but nobody asked, and a viewer can't send anyway.
- **Chat**: never. Six emotes.

### Checks (built dist)

- **Bundle**: main `index` 165.64 → **166.21 kB** (+0.57: `flag.ts`'s remote store and reducer tap, App's three
  lines). New lazy chunk `CoopLive` 31.4 kB (realtime + the screens + the handson sprite/palette bits it draws with).
  `VisitFriend` 43.54 → 49.35 kB (arming/joining UI, `room.ts`, `protocol.ts` additions). `HandsOnShift` 16.89 kB.
- **Tests** 1,368 → **1,386** (+18: `round13.live.test.ts` 13 — codec, input checks, lobby record, five whole bot
  shifts at 0 / 150 ms + 20% loss / 400 ms + 20% loss / a quiet guest / guest-as-chef, each replayed byte-identically,
  pre-service, strangers; `round13.live.screens.test.tsx` 5). `pnpm -r typecheck` clean.
- **Type audit** normal and Bigger: 129 screens each, 0 text < 13 px, 0 errors, within baseline (the live shift needs
  two players and the room mock, so it is covered by the playtest, not the audit).
- **Probe**: no co-op screen is in the probe. `underBar` 1–2 lower than baseline on six desktop runs; `canvasText<13`
  higher on the four phone runs (88→93, 51→62, 82→86, 52→63), all on live service / hands-on frames (`20-service`,
  `21-service-4x`, `61-watch-shift`, `62*`: table numbers and staff names from the existing renderer, how many people
  are on the floor at capture time on a machine at load ~20). HandsOnShift without `remote` is unchanged and the
  Service screen untouched, so this is timing noise; baseline not updated.
- **Balance** (200 seeds): typical 90.0 / cheap 68.0 / nohire 0 — sim packages and `handson` byte-identical to master.
- **Playtest** (`scripts/playtest-coop-live.mjs`, built dist, two contexts at 1024×768 with touch, `?autopilot=0.6` bots
  on both sides; shots `scratchpad/shots/r13/F/`, host and guest at the same moments): invite → join → offer → arm →
  "Live tonight" on both → doors open → host on the pass, guest's floor up → emote heard → 5 s blackout (host: "Bob has
  gone quiet…", back after) → whole shift → "Doors closed" with the guest's numbers → the Round 12 evening card → next
  day, three times; then a host with no `room`: no offer, the turn-based plan as before. 0 page errors.

| Night (mock room) | Round trip shown | Snapshots | Size min / median / max (bytes) | Guest results applied | Replay |
| --- | --- | --- | --- | --- | --- |
| 0 ms | 53 ms | 5.1 / s | 164 / 820 / 1,625 | 34 | identical (301 actions) |
| 150 ms one way, ±60 jitter, 20% loss | 399 ms | 5.2 / s | 165 / 622 / 1,402 | 49 | identical (305) |
| 400 ms one way, ±80 jitter, 20% loss | 918 ms ("slow" offered) | 5.0 / s | 168 / 170 / 566 | 9 | identical (249) |

  The third night's restaurant was nearly empty (a quiet day in the save), hence the small snapshots. The round trip
  includes the mock's Playwright hops (page → Node → page); on a busier machine earlier the same nights read 118 / 450 /
  993 ms and 3.6–4.5 snapshots a second (timers starved at 10–30 fps), which is why the engines are also pumped from
  the animation frame. Emits per side stay near 20 a second (snapshots ≤ 10, presence ≤ 10, heartbeats 2).

## Round 14 — C: never lose a save to a hiccup

Red-team findings U2/S14-4 (High), S14-7, S14-9, S14-10 and U15 (`RED-TEAM-2.md`). Guarded by
`src/__tests__/round14.c.test.tsx`.

### A part that won't load is a connection problem, not a damaged save (U2/S14-4)

- **`lib/lazyRetry.tsx`** is the only way the game makes a `React.lazy` component (the test fails on a bare `lazy(`
  anywhere else; the 50 existing call sites converted, plus the storage notice's two). The import is tried three times
  (now, 0.4 s, 1.5 s), then throws a typed `ChunkLoadError`. Before giving up it fetches `index.html` (no cache) and
  compares its module script names with the page's own: different names mean a new version was deployed under an open
  page (`stale`).
- **Every lazy part has its own `ChunkBoundary`** (made by `lazyRetry`, in the main chunk on purpose). On screen, where
  the part would be: a warm callout, "**Couldn't load this part.** Check your connection, then try again. Your game is
  safe." with **Try again** and, where the screen gives one (`ChunkBack`), **Back**: a planning tab → "Back to the
  menu", a hands-on shift → "Back to the floor", the title's screens → "Back to title", the game screens → "Back to
  title" (Save & quit), the gossip strip → none. The rest of the game stays up; nothing touches the save.
- **Chromium keeps a failed module import for the life of the page**, so a Try again that fails too turns the callout
  into "**Still couldn't load this part.** Reloading the page fixes it: your game is saved first." with **Reload**
  ("You're offline. When you're back online, reload…" while `navigator.onLine` is false). Each try gets a fresh, keyed
  boundary (a boundary reset in place let the second failure through to CrashGuard), and a part closed after a failure
  tries afresh when reopened.
- **A new version**: "**A new version of Full Plate is ready.** Reload to get it: your game is saved first." with
  **Reload**. App registers `setSaveBeforeReload` (save the slot, then flush), `reloadSaved()` waits at most 2 s.
- **CrashGuard** (`components/CrashGuard.tsx`) recognises a chunk error that got past a boundary: "Couldn't load the
  next part of the game." / "A new version of Full Plate is ready." with **Reload** and **Back to title**, never Delete.
  On the genuine-damage page **Delete this game…** (and each "Delete…" in the title's list) now opens a confirm that
  names the game — "Delete Bella's Bites?" — with **Save a copy to a file** first (the raw save as stored, unchecked,
  via `store.saveToFile`), **Delete Bella's Bites** and **Keep it**.
- **Prefetch** (`lib/prefetchSoon.ts` in the main chunk, the list in `lib/prefetch.ts`, its own 6 kB chunk): half a
  second after the planning screen settles, in idle time, every chunk the rest of the day can need — each planning tab
  and what it opens (menu matrix, cookbook, invent sheet, brand card, share card, Regulars book, bank cards), the
  service floor (RestaurantView, decor art, regulars, floor camera), the evening and what hangs off it (extras,
  postcard, morning post, chapter card, regular of the month, game over), the header's sheets (Settings, Words, Save),
  `saveFiles`/`saveCodec` (Save to a file offline) and the storage notice; the chosen path's tab too. Offline it waits
  for `online` rather than spoiling the module map. The hands-on shift and the co-op/visit screens are not prefetched
  (big, optional); offline they show the callout with Back.

### Storage (S14-7, U15)

- **`lib/storage.ts` migration**: the saves move before the index (which moves last, and only when every other key is
  across); each copy is read back before the old key goes (a copy that doesn't match is taken back); a key another tab
  rewrote meanwhile is kept. Until every key is across, the page reads through a **merged view** — the scoped key if
  there is one, else the old one; a write to a key still in the old place goes there, in place (no room for a second
  copy needed); a remove clears both — so no index points at a save it can't reach and, with the storage full, the old
  location stays in charge. A Round 13 half-move (index across, a save left behind) is read the same way and finished
  on a later visit when there's room. `storageFull()` reports the unfinished move.
- **The notice** (`components/StorageNotice.tsx`, a lazy chunk; `lib/storageTrouble.ts` decides, in the main chunk):
  when the account isn't keeping the games and this device can't (`!status.local`) or its storage is full, a warm
  one-line callout with a warning icon, **Save to a file** and a × ("Hide this notice", for this visit):
  - game screens (under the header, mounted by `StatusBar`; not during service, not for a daily challenge): "This game
    can't be saved on this device right now. Keep a copy: [Save to a file]" or "This device's storage is full, so this
    game may not be saved here.";
  - title: "This browser can't keep games right now: each one is gone when the page closes. Keep a copy of each game
    from Your games. [Your games]" (opens the picker, where each game has Save to a file), or the "full" wording.
  The ⋯ sheet's save mark is unchanged.

### Saves (S14-10)

`state/saveCheck.ts`: a menu or set-menu row naming a recipe that is deleted or an old version (`!isLive`) is dropped
on load rather than the save refused; `checkedDecode` returns `repairs` and opening the slot shows a toast: "Dish 12,
Dish 13, Dish 14 and 25 more came off the menu: those recipes are no longer in your cookbook." The game never puts one
there itself (delete is refused while a recipe is on a menu; a new version swaps the row), so real saves are untouched
(all corpus saves load byte-identically). Parked Empire shops' menus and the brand formula are not repaired (left out:
no reachable path puts a dead recipe there, and the 12-recipe cap the reviewer got round is the live menu's).

### Dev switches (S14-9)

`?autopilot=` / `?perf=` and the playtest hooks are a build flag now (`FP_PLAYTEST=1` → `__FP_PLAYTEST__`), not the
`full-plate:dev` localStorage key any page on the origin could set. `docs/PIPELINE.md` "Playtest switches are a build
flag" has the scripts' side (`harness.mjs` `playtestDist()`).

### Settings

No new switch: the callouts don't move (no motion to honour) and make no sound.

### Left out

- Busting the module cache to make Try again work in place (`import(url + "?r=1")`): the failed chunk's own imports
  are cached as failed too, so it would only work for a chunk with no new dependencies; Reload is the honest cure.
- A service worker for true offline play (installing one changes how every deploy reaches a player: a decision, not a
  fix).
- `Service.tsx`'s own floor import (E's file) still has no catch; the prefetch covers it.

### Numbers

- **Bundle**: main `index` 181.53 → **188.69 kB** (+7.16: `lazyRetry` + its boundary, CrashGuard's confirm and chunk
  pages, the storage merged view, `storageTrouble`, `prefetchSoon`, App/StatusBar/Planning wiring). The prefetch list
  is its own chunk (`prefetch` 6.44 kB: its ~30 imports cost the main chunk ~4 kB) and so is the notice
  (`StorageNotice` 1.59 kB). `HandsOnShift` 25.00 → 24.21 (the playtest hooks are dropped from the shipped build),
  `saveCheck` 4.54 → 5.17. `CookbookStrip.css` is now emitted as `invent.css` (same 5.17 kB; the prefetch imports the
  invent sheet directly).
- **Tests** 1,505 → **1,527** (+22, `round14.c.test.tsx`); two existing tests updated for the new flow (the CrashGuard
  delete now has a confirm; the Decorate-tab source check looks for `lazyRetry`). `pnpm -r typecheck` clean.
- **Probe** within baseline (no count rose; nothing new is on a screen the walk reaches). **Type audit** normal and
  Bigger: 129 screens each, 0 text < 13 px, 0 errors. Corpus: every save loads; the Round 10 and the reviewer's Round
  14 save fuzzers pass.
- **Balance** (200 seeds): typical 90.0 / cheap 68.0 / nohire 0 (no sim package touched).
- **Playtest** (built dist, `vite preview` on 127.0.0.1, 1024×768 with touch; shots `scratchpad/shots/r14/C/`): offline
  from the lease → Staff shows the callout, Back to the menu, online → Try again → "Still couldn't…" → Reload → title
  → Continue → the staff room; offline after 3 s of planning → every tab, the menu matrix, service, the evening, the
  postcard and day 2 with no failed request; the reviewer's StaffTab-404 → the callout, no Delete, the save keys
  untouched; storage blocked → the notice on the title and the planning screen, dismissible; a redeploy under a
  running service (every asset renamed) → Jump in → "A new version of Full Plate is ready" → Reload (saved first) →
  Continue, same day. The reviewer's `u-offline-crash.mjs` (phone and iPad) and `u-offline-day.mjs` end on the game,
  not the crash page. 0 page errors.

## Round 14 — B: shared documents have one writer each (S14-2, S14-11, documents outliving the game)

**What's on screen.** Almost nothing new, on purpose: share, visit, review and the co-op day look as they did.
- **Friends card › Visitors**: each row now has a **Hide** button (≥ 44 px, `btn--tap`; aria-label "Hide Sam's review
  from your list"). It hides that visitor on this device only; a line under the list says "N hidden on this device.
  Each visitor's review is theirs: nobody else can change it." One review per visitor per share (a new day's review
  replaces their old one), newest first, at most 50.
- **Visit a friend**: two new notes — "Someone else has already joined that co-op day. Ask your friend for a new
  code." and, for the 1-in-961 case where a code's check letters fit two accounts, "That code is muddled up with
  another one. Ask your friend to stop sharing and share again for a new code." Joining your own co-op code says
  "That's your own co-op day: give the code to a friend."
- **What guests said** on a visit shows only review lines the game itself writes (re-built from the templates); a
  line of the owner's own words is dropped.
- When the host ends the day or the guest leaves, the other side sees "… ended the co-op day" / "… left the session"
  as before, even though the document is now deleted (a document that goes after being seen reads as ended).

**Where the code lives.** `state/share.ts` (codes with check letters, paths, `openShare` by owner id, reviews in the
visitor's own `fpr/<id>`, `listReviews`/`watchReviews`, hide list, private record per account), `lib/coop/protocol.ts`
(paths `fpc/<id>/c<hash>/host|guest`, `HostDoc.guest`), `lib/coop/session.ts` (`findHost`, the host's pin in
`watchGuest`, `partnerOf`, `endHosting`, `leaveAsGuest`, `sweepCoop`), `lib/visit.ts` (`gameLine`), `lib/socialLife.ts`
(lazy: delete / lost game), `scripts/lib/dbRules.ts` (THE declaration + an enforcing store), `scripts/lib/mockClaude.mjs`
(enforces it; `level`, `store.as`), `src/__tests__/ruleDb.ts` (vitest double), `round14.ownership.test.tsx`. Small
hooks: `SlotPicker.tsx` (delete), `App.tsx` (one effect on `gameover`), `saveCore.ts`/`saveStore.ts` (`load({peek})`,
which reads this device's copy and writes nothing), `CoopShiftDock.tsx`/`CoopShiftGuest.tsx`/`VisitFriend.tsx` (new
signatures). The full design, the capability declaration and the per-level table are in COOP-NOTES.md "Round 14 — B".

**Settings.** None. No motion or sound added.

**Left out, and why.**
- As built, the artifact's owner couldn't moderate a share or review (`write: "self"`). Changed at the v15 publish to `write: "owner"`: the artifact's owner can tidy; no one else can write another player's documents.
  To moderate they would publish looser rules, which the platform allows any time; Hide covers the owner's own list.
- Nicknames are still free text within the filter: Mallory can call herself "Carol". She can't touch Carol's review,
  and the owner can hide her.
- A game deleted on a device with no copy of it (account-only) can't be matched to its share; its snapshot stays until
  the player stops it. The co-op docs of a player who never comes back stay (readers treat them as over after two
  hours); nobody else can delete them. Worst case and budget: COOP-NOTES.
- Who becomes the guest is first-come (the host pins the first). The live room's own pin is S14-3, Builder A's.
- The 160-character limit on snapshot review lines stays; the lines are now checked, not just cut.

## Round 14 — A: live co-op integrity

A fix round for the live co-op shift and the turn-based co-op day (`docs/RED-TEAM-2.md` S14-1/G1, S14-3, G3, G5, S14-5,
U6; `docs/REVIEW.md` R13-N1/N2). The host's game stays the only authority; what changed is how little it now takes on
trust.

**What the guest can no longer do** (`lib/coop/realtime.ts`)
- *Spend the host's money* (S14-1/G1). Every guest result still passes `checkResult` (shape, role), then `vetResults`
  against the HOST's game: a server's drop names plates that are on the host's pass, not already served, each plating
  dropped once (`id@platedAtTick`); a chef's drop is charged for a ticket the host's game shows them holding (claimed by
  the human cook, or claimed in an earlier batch the host hasn't rendered yet), once, the cheapest if several. The cost
  is the host's own: the dish's food cost from `dishProfiles` (×0.6 for raw), whatever the guest wrote. Drops at least
  1.2 s apart. No named plate, no drop.
- *Run up a bill*: the guest's drops are capped per shift at half the food cost of every plate fired tonight, never
  under £15. The drop that would cross it is refused and the guest is **benched**: the sim's fallback takes their role
  till close, nothing more of theirs is applied, and both HUDs say why ("Bob's dropped plates have cost £18.40 tonight,
  so the team has the tables till close." / "Too many dropped plates tonight: the team has your tables till close.").
- *Flood with batches*: the budget counts **results** (12 a second, burst 48), not messages; a batch it can't cover is
  left unacknowledged, so an honest guest's re-send lands a moment later.
- *Send every ticket back*: only plates on the pass are ever re-fired, at most three a drop, once each.
- *Plate above the dish* (G5): a guest's `PLATE_COOKED` quality is held to the dish's ceiling on the host.
- **Sim-side guard** (`sim-core/src/commands.ts` `playerDropped` only): a drop re-fires only tickets that are on the
  pass, and a drop naming plates costs at most those dishes' food cost (a name that isn't a ticket any more keeps the old
  £50 cap). Solo play never names anything else, so solo, the corpus and balance (90.0 / 68.0 / 0 at 200 seeds) are
  unchanged. A quality clamp in `playerCooked` was tried and left out: three Round 3 sim tests feed it qualities above
  the dish's ceiling on purpose, so the clamp lives on the co-op host instead.

**Who is who** (S14-3)
- The pin is checked before any budget is spent, and each peer has its own message bucket: a stranger's flood costs the
  guest nothing.
- `setPartner({ by, gen })` on both engines: `by` is the partner's platform id as the lobby vouches for it (builder B's
  `partnerId` / `hostId`, from the path of their document); `gen` is the partner's lobby document generation (the
  guest's `joinedAt`, the host's `createdAt`). With `by` known only that account is pinned and a wrong pin made before
  it was known is dropped. Without it the first tagged sender is pinned, and another account may take the pin only after
  the old one has gone quiet AND the lobby document has changed. The same account on a new page (a reload) takes it at
  once. **Merge note:** this branch passes `guestId={null}` (CoopShiftDock) and `hostId={null}` (CoopShiftGuest); with
  B's branch those two props take B's `partnerId` / `hostId`.
- A fake host can't feed the guest's screen once the host is named; before that, it can only if it speaks first.

**Reloads** (G3): each guest page has a session id (`sid`) on its hellos and batches; the host keeps the last batch
applied per page session (eight remembered; the current one never evicted) and the floor says which session its `ack`
counts for (`as`). A reloaded page's first batch lands; an old page's ack never clears a new page's batches.

**Emotes** (R13-N1): each emote is acknowledged (`{a: n}` on `fp-emo`) and re-sent every 700 ms until it is, two
re-sends at most; a re-send of one already shown is acknowledged again and not shown twice.

**The live lobby** (R13-N2): while the doors are shut the guest's waiting card has **How the shift works** (the
phone's three cards, or the laptop's three steps, in a `<details>`); at doors-open both how-to flags are marked seen, so
the guest's shift opens straight onto the floor and never sits on cards while the host's clock runs.

**The turn-based co-op day** (`screens/CoopShiftDock.tsx`)
- *A friend who closed the tab* (U6): while a friend is in, the host keeps one ping out (a write to the host's document
  every 15 s once the last is answered). One unanswered for 45 s: "**Bob** seems to have gone: no answer for 45 seconds."
  with **Keep waiting** (another 45 s) and **End co-op**; the pill reads "Co-op · Bob seems to have gone". Any answer
  clears it.
- *On a phone* the panel starts folded, and the pill and the open panel sit above whatever the page keeps at the bottom
  — the tab bar, the dock with Open for service, the service sheet and its urgent line — measured as the page lays out
  (`phoneSpot`, every 400 ms and on scroll, phone only), so neither covers them upright or sideways. With almost no room
  (the sheet pulled to full) the pill hides. No `phone.css` rules: the placement is inline, in this lazy chunk.
- *"Use it"* (S14-5) lists every change: eight folded with **Show all N changes**, biggest price moves first, any move
  over ±30 % in bold with "(+200%, a big change)". The button says **Use these 8** while folded and applies exactly the
  rows on screen that are still in the plan (a newer plan re-renders the list first).

**Tests**: `round14.coop.test.ts` (the reviewers' attacks as permanent tests: cash unchanged under 31 messages of 20×16
drops, a drop naming every ticket, host pricing, the results budget, benching, a chef's drop, the cap, the sim guard,
G5, S14-3 ×5, G3 ×2, emote re-send and give-up, and a live shift's save with a solo save's shape);
`round14.coopday.test.tsx` (phone fold, the heartbeat with fake timers, the plan list both ways, the lobby how-to).
**Playtest**: `scripts/playtest-coop-r14.mjs` against the built dist — a hostile guest (Bob's own pinned page sends
full 4 KiB messages of fabricated drops for 2 s, a drop naming every ticket id heard on the room, a quality-100 plate;
Mallory floods the room and sends Bob a fake host's room), the heartbeat with Bob's tab closed, and the phone checks
with `document.elementFromPoint` at 390×844 and 844×390.

**Left out**: a dirty-tub drop from a live guest still costs the host nothing (it never did: `checkResult` drops it);
honest guests are trusted for timing (a guest chef can still plate a claimed ticket as fast as they like — bounded by
the results budget, and it only helps the host); the guest side has no "host seems to have gone" for the turn-based day
(the guest's screen already says when the session has ended or expired).

**Numbers.** Tests 1,505 → 1,530 (game 777; +19 `round14.coop`, +6 `round14.coopday`), all passing. Main chunk
181.53 → 181.54 kB (unchanged: everything here is in lazy chunks); CoopLive 32.98 → 38.88 kB, VisitFriend (holds the
dock) 49.69 → 53.18 kB. Audit and audit:large: 0 text under 13 px, 0 errors. Probe: no change from master's dist on
this machine (768×1024 compared side by side: identical); the `covered` excess over the stored baseline is master's
too, so no re-baseline. Balance at 200 seeds: 90.0 / 68.0 / 0.
**Playtest** (built dist, `vite preview` on 127.0.0.1; shots `scratchpad/shots/r14/A/`): `playtest-coop-r14.mjs` all
checks, 0 page errors — the fabricated drops cost £0 (49 messages refused), a drop naming all 28 ticket ids heard on the
room honoured one plate on the pass (£0.40, cap £30.22), Mallory's 600-message flood left Bob "here" and his taps
landing, Bob's screen stayed Alice's restaurant; Bob's closed tab noticed after 53 s; the phone pill/panel cover
nothing at 390×844 or 844×390. `playtest-coop-live.mjs` (R13 F's) 0 ms and 150 ms + 20 % loss: replays byte-identical,
39 and 54 guest results applied, 0 refused from the honest guest.

## Round 14 — D: a fair daily challenge

Fixes RED-TEAM-2 G2, U8, G6, G7, S14-6 and answers the cross-engine determinism worry. The simulation is untouched:
everything below is built with ordinary commands and state fields the sim already has (`footfallMods`, `starterLoan`).

**On screen**
- **Title**: "Today's challenge" now carries a second line with today's scenario name and, once she has one, her best
  today ("Rush week · your best 2,150"). It reads `lib/challengeToday.ts` (date, template rotation, bests: no sim, no
  lazy chunk). The button's name stays "Today's challenge"; the line is its description.
- **From inside a game**: Settings' game menu (the gear, or ⋯ › Settings on a phone) has **Today's challenge**
  ("Saves this game first. You come back to it after."). App saves and flushes the slot, opens the challenge, and the
  intro's back button reads "Back to <restaurant>"; the score screen's second button and Save & quit during that
  challenge also go back to the same game (`App.tsx` `openChallengeFromGame` / `leaveChallenge`, `chReturn`). Not
  offered during service or inside a challenge.
- **Intro goal lines** are rewritten for what each template now asks (`GOAL_HINT`, with glossary terms for takings and
  popularity).
- **Score screen**: a new **Guests** line (2 points each); **Takings** counts each bill up to a cap (1.5× what a guest
  spent there last week; the note says so when it bit); **Losses** include money borrowed during the run. A missed goal
  gets a **What went wrong** line (`whyMissed`: the bank, days shut, prices far over the suggested ones, the kitchen
  running out of food, then the goal's own shortfall). Five Skips now reads "From day 4 the room was nearly empty: the
  kitchen had run out of food. Order stock each evening…".
- **Codes** are eight characters ("4FG8 8NCQ"): code version, date, score, an 8-bit fingerprint of the built starting
  state, a 7-bit check. Compare says what their code says ("Their code says 2,150: 170 more than yours."), never who
  won. Refused politely: an old six-letter code ("from before the daily challenge changed"), another code version, a
  score above the day's ceiling (`ceilingOf`: the goal, 5★, and every seat the room could ever hold, full, twelve turns a
  service, five days, each bill at the cap; about 15–25k against honest play's 2–5k). Same day, different fingerprint:
  "You two were given different versions of today's challenge (different game versions or browsers), so the scores
  can't be compared." The other side's box is dashed when the two aren't comparable.

**The scenarios** (`lib/challenge.ts`)
- Built on the starter-library pack (`careerContent`), so no `fd_`/`ff_` dish or another game's invented dish reaches
  the menu (G2).
- Rush and Festival add a `footfallMods` entry (source "challenge", ×1.5 and ×1.3, five days: it ticks down each
  morning and is gone after the fifth, G7). Rival adds ×0.85 (the place across the road pulling people away) and prices
  ×1.3.
- Inspector comes on night 4 or 5 and wants that night at least the same weekday's stars a week before less 0.3 (capped
  at 4.6★), **from at least 80 % of that night's guests**: a kitchen left to run out, or prices that empty the room,
  can't pass on a handful of happy guests (U8). Rival asks for 85 % of last week's guests and popularity no more than 4
  below where it started.
- Rescue scores the five days' own profit (bills capped as above), so the starter loan and any cash from elsewhere don't
  count; the target is the last five days' profit + £50 ("Lose less than £460 by Monday (the last five days lost
  £516)" when that's still negative). The bank's once-only first-wage loan is marked spent at build (`starterLoan:
  true`), so firing everyone to borrow isn't a move (G6).
- Rush 1.05× last week's guests (with the 1.5× crowd), Walkout 0.9×, Festival 1.1× last week's takings.
- `ChallengeMeta` gains optional `v`, `template`, `fair`, `fp`, `guests`, `loan0`, `prev` (all in `saveCheck.ts`); a run
  saved before this round still loads and scores (fallback cap, no fingerprint). Bests carry `v` and `fp`; a best from
  before Round 14 stays in "Your best days" but isn't "your best today". Mirrored best keys gain a `:2` suffix.
- A late autosave that was still packing when the run ended no longer writes the run back (`saveRun`/`clearRun`).

**Guards**: `round14.challengeFair.<template>.test.ts` (six files, `challengeFair.ts` + `challengePlayers.ts`): 90
consecutive dates from 11 Nov 2026 × all six templates, each played by five Skips, typical, balanced, a simple best
effort (fix the stated problem / as is / a fresh team × balanced or typical), and seven degenerate scripts (prices at
£200, prices ×3, never restock, fire everyone, shut five days, fire and borrow and stay shut, fire and borrow and run it
alone). Five Skips miss on every date; every degenerate script scores below the best honest one on every date; an honest
script meets the goal on every date; the best script stays under half the ceiling. `FP_CHALLENGE_DATES` shortens it
locally. `round14.challengeEngine.test.ts`: the build with Math.log/cos/sqrt/exp/pow nudged ±1 ulp and +10⁶ ulps
(each alone and all together, six dates) is byte-identical. `round14.challenge.test.tsx`: the reviewers' reproductions.

**Left out**: the score code still has no secret (nothing offline can stop someone typing a made-up score below the
ceiling); the compare line is worded accordingly. The fingerprint is 8 bits, so two different builds match by chance 1
time in 256. Yesterday's challenge still can't be replayed.

## Round 14 — E: the first hour on a phone

Fix round for RED-TEAM-2 U1, U3, U4, U7, U11, U12, U17, U18, U20 and discoverability. Tests: `round14.e.test.tsx`
(31). The probe gained two counts (`clipped`, `notAtTop`) and its walk now scrolls each screen to its foot before moving
on, so a kept scroll position can't pass unnoticed.

### On screen

- **Every screen starts at the top** (U1; `lib/scrollTop.ts`, wired in `App.tsx` and `Planning.tsx`). A change of
  screen (title → picker → lease → planning → service → evening → morning post → planning; win, game over, the score,
  a hands-on shift starting or ending) scrolls the page and the `.screen` box to 0. Focus moves to the new screen's
  heading (`tabindex=-1`, no scroll) only when the pressed button has gone, so a keyboard player never loses a control
  that is still there. For 2.5 s after a screen change, or until the first touch, click, key or wheel, a control that
  focuses itself (React `autoFocus`: the evening's Next day, game over, the challenge) keeps its focus but not the
  scroll — this is what opened the evening 488 px down. **Planning tabs** each keep their own position for the day
  (`TabScrollMemory`): the first visit of a day is at the top, coming back to a tab puts it where she left it, a new
  morning forgets all. **Shortcuts land on what they are about**: "Hire someone first" and hire goals on the wanted
  candidate (`.candidate--wanted`, else the hiring sheet), the "Step 1: add dishes" nudge on the starter-menu button
  (also when Menu is already open), the "New thing to try" buttons and the phone chips on their card.
- **Price stepper** (U3): on a phone a menu row is name and facts, then the stepper on its own full-width row, then
  margin and Rest / remove — the same with the Goals panel up or not, at 390 and 320. Steppers never clip their own
  buttons on a phone.
- **Service sheet's peek** (U4): a 44 px chip under the urgent line, **Cook it yourself** (no chef on, or by default) or
  **Serve it yourself** (kitchen staffed, floor not), "for the rest of tonight". Filled green on Days 1–3 and whenever
  no chef is on; an outline chip after that. The sheet body keeps the full Jump in card. Wording that promised she'd
  cook while she watches is gone: the dock says "Hire a chef (or you'll cover the kitchen, slowly)" / "No chef on for
  Mon — you'll cover the kitchen" / "…you'll cover the floor"; the peek's amber line says "You're watching · covering
  the kitchen, slowly".
- **New game** (U7): the start picker no longer asks an owner where to open ("Next: name your restaurant, pick its
  street and sign the lease"; careers still pick a street there). The lease screen is one flow: **What's it called?**
  first (in view before the keyboard opens; Enter / the keyboard's Next goes on to the streets), then **Where will you
  open?** once, then How tricky (the picker's answer as a one-line reminder with Change), seed, Quick year, Sign the
  lease. On a phone the streets are a compact list: name, blurb, rent and footfall; who walks past and the busy months
  only on the picked street.
- **Toasts** (U11): upright, a toast spans the width just above the dock (one or two lines); in service on any phone it
  sits along the top edge over the header, clear of the floor's middle, the peek and Skip; sideways and at 200 % zoom it
  sits top right, at most 46 % of the width.
- **Small screens** (U12): 320 px has no sideways scroll (the Today's menu / Menu matrix toggle was 16 px too wide, and
  once someone was hired a staff card's seven 44 px day buttons widened the layout viewport to 374 px: they wrap now)
  and the tab bar's tabs share the width. Sideways and at 200 % zoom the panel's Skip to evening sticks to the panel's foot.
  `viewport-fit=cover` in `index.html`; the header, the sheet's peek and the sideways page/header/service padding take
  the safe-area insets (the tab bar, dialogs and the hands-on frame already did).
- **Hands-on upright** (U17): the how-to never shows under "Turn your phone sideways" — the turn card first, then the
  how-to (`useRotateCardUp`, a tiny store in `RotateCard.tsx`). **Office** (the phone's way out of the shift) is a
  glossary term ("Back to watching"); "On the **pass**" in the Jump in card tips the pass.
- **Postcard** (U18): **Share postcard** opens the phone's share sheet with the PNG where `navigator.canShare({files})`
  says yes (Save stays beside it); elsewhere Save postcard as before. The room in the picture is the night's busiest
  moment of service, drawn paused (`lib/floorFrame.ts`: the app reducer hands over every service tick, "ticks" and
  "skipShift", so a skipped night counts too; the one with most guests in is kept by reference — a memory-only cache
  that changes no state), not the empty room after closing; after a reload it falls back to the room as it stands. A **Best
  night yet** badge sits on the room's corner (and a line in the dialog) when the night made more profit than every
  other day, two nights in.
- **New thing to try** (discoverability; `components/TryCard.tsx`, lazy, rules in `lib/tryNext.ts`): one card under the
  gossip on the planning screen. Never before Day 2; one item a day (a day that showed an item shows it or nothing, so
  dismissing doesn't bring on the next); the button goes there and counts as done; × is gone for good; an item left
  alone three days retires itself. Order: cook a shift yourself (Day 2; "Cook tonight" opens service and starts the
  hands-on shift), brand kit (Day 2), invent a dish (Day 3), today's challenge (Day 3; saves and leaves the game),
  postcard (after the first profitable night), regulars (when the first joins), rival (when they first post), share
  with a friend (Day 5, only where claude.ai's db is reachable). **Settings › New things to try** turns it off.
  Stored in `full-plate:try-next:v1` through `lib/storage` (prefs, not the save). On a phone (either way up) a row of 44 px
  **chips** at the top of the Menu tab (Your cookbook — where Invent a dish is —, Recipe book) and the Restaurant tab
  (Brand & postcard, Rival, Regulars, Friends) jumps to cards that sat two to four screens down.
- **Polish** (U20): game-over tiles wrap ("1.9" and its stars stay in the tile); per-dish pictures (`lib/dishIcon.ts`:
  🥖 garlic bread, 🍤 prawn cocktail, 🍲 soup…; drinks matched only against drink words, so steak & ale pie is a pie);
  "Recipe book — Recipes that come with the game…" and "Your cookbook — Recipes you made up…"; one restock wording
  ("Restock for tomorrow" on the morning warning too). The year-two fork's two cards stack on a phone (the new
  `clipped` count found "Be the best →" cut off).

### Where the code lives (merge watch)

| File | What changed |
| --- | --- |
| `lib/scrollTop.ts`, `lib/floorFrame.ts`, `lib/dishIcon.ts`, `lib/tryNext.ts`, `components/TryCard.tsx` | new |
| `App.tsx` | the screen-change effect (`screenKey`), `onCookTonight` / `onChallenge` to Planning |
| `screens/Planning.tsx` | tab memory + landings (`goTo`, `landingFor`), TryCard mount, phone chips, dock wording (F also touches the open-for-service confirm) |
| `screens/Service.tsx` | `PeekJumpIn` / `peekJumpRole`, peek wording, the "pass" term |
| `state/gameReducer.ts` | two lines: `noteFloorFrame(game)` in the "ticks" and "skipShift" loops (no state change) |
| `screens/NewGame.tsx`, `screens/StartPicker.tsx` | U7 order; owner skips the street on the picker |
| `components/Toast.tsx`, `RotateCard.tsx`, `screens/HandsOnHowTo.tsx`, `HandsOnShift.tsx` (one line), `lib/glossary.ts` (`office`) | as above |
| `lib/postcard.ts`, `components/PostcardDialog.tsx` | share, busy frame, best-night badge |
| `screens/planning/MenuTab.tsx`, `CookbookStrip.tsx`, `StockWarning.tsx` | icons and one-line wordings (F owns review text, not these lines) |
| `components/SettingsBody.tsx` | one row (New things to try) |
| `phone.css` | one "Round 14 — E" section at the end of each block; `theme.css` one marked block at the end |
| `scripts/probe.mjs`, `scripts/lib/harness.mjs` | `clipped`, `notAtTop`, `toFoot()` before tab changes, `{ scrolled: true }` on shots the walk scrolled itself |
| `__tests__/starsReview.test.tsx` | the one-tap order's button name (/Restock for tomorrow/) |

### Settings, motion, sound

One new row: **New things to try** (on). Nothing new animates (scroll resets are instant; `scrollIntoView` for a
landing uses the default instant behaviour) and nothing new makes a sound.

### Checks (built dist)

- **Main JS 181.53 → 189.09 kB** (budget 200): the scroll rules (`lib/scrollTop`), the per-dish pictures (`lib/dishIcon`,
  MenuTab is first-paint), the peek chip, the tab landings and chips. New lazy chunks: `TryCard` 3.00 kB, `tryNext`
  2.00 kB (shared with SettingsBody), `share` 8.01 kB (state/share.ts, now its own chunk: TryCard asks whether sharing
  works; `VisitFriend` 49.69 → 41.98 kB accordingly). `NewGame` 6.72 → 7.26, `PostcardDialog` 2.65 → 3.37, `postcard`
  9.45 → 10.64, `SettingsBody` 6.85 → 7.29, `StartPicker` 5.85 → 5.89, `HandsOnShift` 25.00 → 25.08 kB.
- Tests 1,505 → **1,536** (+31, `round14.e.test.tsx`); `starsReview.test.tsx` finds the one-tap order by its new name.
- Type audit Normal and Bigger: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- **Probe** (all ten runs, 0 errors, every screen reached): new counts `clipped` **0** and `notAtTop` **0** on every run
  (on master `823733b` the upright phone had clipped 21 — the menu's seven price steppers twice, the fork's "Be the
  best →" — and notAtTop 18 of 44 screens). Baseline re-set; what rose: `term` 17 → 19 on the eight non-upright runs (the
  "pass" tip in the Jump in card, on the two service screens: asked for by U17; the card is in the sheet's hidden body
  at an upright peek), `underBar` +1 on 844×390 Normal, 1024×768 and 768×1024 Bigger and +4 on 844×390 Bigger (the
  evening now opens at its top, so a term near its foot sits under the dock where before the page had been scrolled
  past it; the dock's hints are a few words longer). Everything else equal or lower.
- Headless (real pack, 200 seeds): typical **90.0 %**, cheap **68.0 %**, nohire **0 %** — no sim package touched.
- **Playtest** (built dist, `vite preview` 127.0.0.1, Playwright; shots and contact sheets
  `scratchpad/shots/r14/E/00-contact-phone.png`, `00-contact-ipad.png`): iPhone 390×844 touch and 1024×768 touch, a fresh
  game: picker (no street question) → lease (name field at y 123; Enter → streets; High Street) → day 1 at the top →
  Step 1 lands on the starter button → seven steppers whole → Staff / Restaurant at the top, back to Menu where she left
  it → five days, restocking each evening; the peek's Cook it yourself (loud Days 1–3, quiet from Day 4); Day 2 cook it
  → turn card alone, then the how-to → Office → evening; New thing to try Day 2 (×: gone, nothing else that day), Day 3
  Brand kit → lands on the brand card, Days 4–6 Invent a dish (then it would retire); Day 3 postcard with guests at the
  tables and the Best night yet badge. Every arrival scrollY 0, no sideways scroll, **0 page errors**. The reviewer's
  `u-scroll-all`, `u-stepper` (390 and 320), `p13-sheet`, `p2-newgame`, `u-320` and `p15-sweep` (phone, sideways,
  200 %, 320) all pass.

### Left out, and why

- The postcard's busy frame lives in memory only: keeping a whole GameState in the save for a picture isn't worth the
  save size or a schema change.
- `Challenge.tsx` / `ChallengeScore.tsx` (D's) keep their `autoFocus`; App's hold keeps the page at the top anyway.
- The peek chip covers chef and server; the bar stays in the sheet's Jump in card (a bar shift is a third role she
  meets later).
- Discoverability for live co-op: the Friends card is the door; co-op itself is A's and B's this round.

## Round 14 — F: make the days worth playing

Fix round for RED-TEAM-2 G4, U5, U9, U10, U13, U14, U16, G9, G10 and "repetitive from day 6 on a phone". The sims are
untouched (no file under sim-core / sim-empire / sim-stars / sim-career / handson changed); everything below is
game-side presentation or content words.

### On screen
- **Regulars (G4, `lib/regulars.ts`)**: a VIP order names a dish she cooks — one of the beat's dishes ordered that day,
  else one of hers from the same course, else the seed's pick. An order unmet by its third weekday (or the first open
  day after it, so a shut weekday can't stall it) **lapses**: "{name} went elsewhere that night" (content
  `regulars.lapsed`), no photo, the next order is set. The Regulars book says the last-chance day; the Evening's
  "Your regulars tonight" labels it "went elsewhere tonight"; a lapse never makes "Regular of the month". Memo format
  unchanged: a lapsed beat is `[beat, day, 0]` with no dish (R13 stored a dish for every bad beat, so old memos read
  the same); an R13 memo with a stuck order lapses on its next open day.
- **Rival (G10, `lib/rival.ts`)**: their week = her average night over the four weeks before it − an edge (0.08 at
  ≤ 2.5★ rising to 0.12 at ≥ 4★) + half the old district lean + ±0.25 wobble, floor 1.5, cap 4.8. Measured (8 seeds ×
  a year): typical 61 %, balanced 64 %, premium 64 %, cheap 61 %, learner 66 %, decorator 59 % of weeks won; nohire
  30 % (was 80–95 % / 1 %). Only **contested** wins count toward the framed clipping (she opened ≥ 3 nights and won by
  ≤ 1★); other wins neither count nor break the run. The streak line counts the same way. Clippings already earned stay.
- **Nothing to cook (U5)**: Planning's Open, on a day every active dish is out of stock, asks first
  (`confirm-nofood`): "Order stock and close today · ≈£X" (ORDER_STOCK of `tonightRisk` lines + CLOSE_TODAY), "Change
  the menu", "Open anyway". The sim has **no same-day order**, so there is no "Order for today"; the confirm says stock
  arrives tomorrow. Empty menu: Open is already disabled. Evening headline for a night nobody ate
  (`lib/evening.ts zeroNightCause`): closed / empty menu / "Nobody ate: the larder was empty." / nobody on / nobody
  came, with a line under it.
- **Profit vs cash (U9)**: tonight's big figure is a button; one tap shows two lines — stock cooked or binned tonight
  (food cost + prep + spoilage) vs stock ordered today (`game.orders`, paid when ordered).
- **Reviews (U10, `lib/reviewLines.ts`)**: each stored line is matched to its template; one already shown tonight is
  re-worded with the next unused template of the same pool (deterministic by review order); a used-up pool is counted
  ("3 more guests said much the same."); the dish is named as it is now and a "Cola or lemonade" guest had one of them.
  Display only — the save keeps the sim's words. 22 templates re-worded (CONTENT-NOTES "Round 14 — F").
- **Bank and game over (U13)**: the first-wage loan card says the cash below which it goes; once gone, a card (Evening)
  and the bank card say so and how to get it back (`loanGone`). Game over leads with "You had no staff…" and/or
  "nothing on the menu could be cooked" when the last fortnight shows it (`bustLead`).
- **Chapters (U14)**: a losing month scores 1 star, 2 if better than the month before (month 1: second half beat the
  first). "Make it pay" advice: no staff → hire a chef; cooked alone most days → a chef on every day's rota; ≥ 2 empty
  larder nights → restock; else whichever of wages or food took more ("trim the rota" only with a rota).
- **Lease (U16, `components/LeaseMoney.tsx`)**: savings + loan − fit-out − deposit = cash on day 1, read from a real
  `newGame` so it always adds up.
- **Invented dishes (G9)**: `applySoftDrinks` swaps the poured ingredients' words inside invented dishes' descriptions,
  both ways, when the setting flips (content `softDrinks.ts`).
- **A decision a day**: the morning **Today** card (`components/TodayCard.tsx` + `lib/today.ts`, lazy, voices chunk;
  mounted in Planning under the gossip, not on day 1, the wide tabs or in a career): a VIP order due today with the tap
  that helps (put it back on / add it at its usual price when the larder can make it / see the larder / last-try
  warning) and the rival's week (Monday: their target; Sunday: where the week stands; "See the rival"). The Evening
  shows **One thing for tomorrow** (`lib/tomorrow.ts`) when the sim's tip has nothing: a dish that ran out, long waits
  (≥ 4 walk-outs and ≥ a tenth of covers → Rota), or the dish keeping the least of each £1 against the best of its own
  course (one-tap 10 % rise tomorrow, never past 1.2× its usual price).

### How much of the repetition this addresses (honest)
Measured on the typical bot, days 6–30: the Today card has a row on 13 of 25 mornings; "one thing" fills 7 of 25
evenings the sim's tip leaves empty (in the 1024 playtest it showed on all 12 evenings, mostly waits and run-outs). Most
mornings still need four taps when nothing is live. Every row is an existing lever; none changes what the sim does.
Not possible without a sim change: a **day's special to push** (no featured-dish or promotion mechanic exists; the
event deck and incidents are already shown as cards), a same-day emergency order, weather/footfall choices, a
"slow night, send someone home" call during service. Those are the next lever if days should feel different.

### Left out
- The stock warning is not repeated on the Today card (StockWarning already has a one-tap morning order).
- Gossip still says "ran out / took it off part-way through" the morning after an empty-larder night (the sim logs the
  auto-86 at opening as a run-out; `lib/gossip.ts` reads that). Not mine to change this round.
- The margin line repeats while she ignores it (same dish, same numbers); it stops once the price is 1.2× usual.

### Numbers
- Main chunk 181.5 → **183.24 kB** (Evening: review display, one thing for tomorrow, profit tip, zero-night line;
  Bank's `loanGone`). New lazy `TodayCard` 4.24 kB (+0.43 kB css); `NewGame` 7.94 kB (LeaseMoney).
- Tests 1,505 → 1,539 (+34: `round14f.regulars` 7, `.rival` 3, `.reviews` 3, `.nofood` 6, `.money` 8, `.days` 5,
  content `round14f.softBlurb` 2).
- Type audit normal and large: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- Probe: `underBar` 844×390-normal 21 → 22 and 1024×768-large 7 → 8, both on `30-evening` (the one-thing card in the
  tip slot moves which line sits under the dock at capture); 1024×768-normal and 1280×800-large went 1 lower. Baseline
  raised for the two, the rest left as they were.
- Balance (200 seeds): typical 90.0 / cheap 68.0 / nohire 0; no sim file changed.

## Round 15 — C: dark mode, a calmer phone morning, the polish list

No sim change (`git diff 8eb6b8e -- packages/sim-* packages/handson` is empty). Tests: `round15.c.test.tsx`; one
existing expectation gained the new setting (`r7shell`: `theme: "auto"`, as R12-A and R13-C did for theirs).

### On screen

- **Settings › Appearance: Light / Dark / Match device** (U19; default Match device). Dark is the same restaurant after
  closing: warm charcoal panels (never grey or blue), cream ink, the header band the darkest thing on the page. Every
  screen follows — title, picker, lease, planning (all tabs, the menu matrix and its phone list), service, the evening,
  the fork, game over, the win, Empire (world map at night, the city map's districts, the board), Stars, the career
  screens, the hands-on shift, the brand kit, invent a dish, today's challenge, visit a friend, every dialog and toast.
  - **Accents** are a step lighter in dark, so they read as text on the dark panels *and* carry dark text when they are a
    fill (`--on-fill`): the primary button is coral with charcoal lettering, the green buttons light basil. (No colour
    can do both with white text: white on X ≥ 4.5:1 needs X's luminance ≤ 0.18, X on charcoal ≥ 4.5:1 needs ≥ 0.22.)
  - **Toasts** invert (a cream chip with charcoal text) so they still stand off the page.
  - **The floor canvas** is drawn at night: darker boards, tiles, steel, paving and furniture, lamps a little brighter
    (`--art-*` in `dark.css`, read by `canvas/artPalette.ts`); its labels follow the tokens (cream on charcoal chips).
    It re-reads its colours at the next frame when the theme flips, mid-service included.
  - **The hands-on kitchen** gets the same night art; its tickets, prompt and hint pills, mini-game cards and HUD keep
    the light inks (paper tickets in a night kitchen), because the package's renderer pairs ink/paper with fixed
    colours of its own (`packages/handson` is untouched).
  - **Maps** (`map.css` variables): night sea and land, light labels on dark halos. **Charts**: the menu matrix's
    quadrants and labels, the evening's and the board's bars (grid lines from `--chart-grid`). **Focus rings**: the
    light sky ring (≥ 3:1 on every dark surface).
  - **The brand kit**: brand colours are only ever fills and stripes with auto light/dark text, so they read on both;
    the logo chip sits on the dark panel. **The postcard keeps its own (light) look** in dark — its room is drawn with
    the light palette (`RestaurantView(canvas, "light")`) and the win picture uses the light tokens.
  - **No flash on load**: `public/assets/theme-boot.js`, a classic same-origin script in `<head>` (the Pages CSP's
    `script-src 'self'` allows it; nothing inline, no hash needed), sets `data-theme` before the first frame from the
    stored setting (read only, with `lib/storage.ts`'s key scoping and its pre-migration fallback). `lib/theme.ts` takes
    over when the app runs: Settings, the device switching while Match device is on (live), the account's copy of the
    settings. `<meta name="color-scheme" content="light dark">`, `color-scheme` on `:root`, and two media-keyed
    `theme-color` metas (both set to the chosen page colour when she picks Light or Dark).
- **The phone's morning strip** (R14.10): on a phone (≤ 480 px) the morning's notices (stock warning, fatigue, bank),
  each Today row, the Try card and the gossip are one row she swipes (scroll-snap, the next card peeking in at the
  right edge), urgent ones first, gossip last. Each card keeps its own content and buttons (the Today card's rows each
  become a card; A's JSX is untouched — Planning only gained the wrapper `.morning`, which is `display: contents` on
  tablets and desktops, so nothing moves there). The day's three beats fit one line (the beats still to come show
  their icon only; the list's label names all three). Measured on the owner-planning save, days 21–26 at 390×844:
  the tab content starts at **474–622 px** (was 704–1311 px; on Day 26 with the Today card and the Try card up, 1311).
- **Polish** (R14.11 and the sweep):
  - The service sheet's peek has a **Bar** chip beside Cook / Serve it yourself ("Run the bar yourself, for the rest
    of tonight"); below 360 px the "for the rest of tonight" note hides so both fit.
  - The dock's hint strip on a phone: a long hint wraps onto two lines inside the strip instead of being cut mid-word
    at the edge (320 and 390); the strip snaps hint by hint.
  - 640×400 Decorate tab: measured on this branch, Decorate ends at 427 px inside a strip ending at 431 (its 4 px end
    padding) when scrolled to the end; nothing past the edge, so nothing to change.
  - The R14 Friends card's Hide wrap: fixed by the R14 review (R14-10); not re-run here (needs the co-op mock).
  - Found in the sweep: the Stars hero's three stars and the menu matrix legend's "●" were counted as low-contrast
    text in light too (decorative glyphs); now `role="img"` with the count in its label / `aria-hidden`. The probe's
    light `contrast` falls accordingly. The morning icon in the day's beats was ink on amber (dark: charcoal).

### Where the code lives (merge watch)

| File | What changed |
| --- | --- |
| `lib/theme.ts`, `dark.css`, `canvas/artPalette.ts`, `public/assets/theme-boot.js` | new |
| `lib/settings.ts` | `theme` field (default "auto"), `applyTheme` wherever text size and motion are applied |
| `theme.css` | literals that were text-on-wash, washes and tinted borders became tokens (light values = the literals); `--on-fill` for text on fills; one "Round 15 — C" block at the end |
| `phone.css` | one "Round 15 — C" section at the end of the ≤ 480 px block |
| `main.tsx`, `index.html` | `import "./dark.css"`; color-scheme / theme-color metas and the boot script |
| `components/SettingsBody.tsx` | one row (Appearance), marked `R15-C` |
| `screens/Planning.tsx` | the `.morning` wrapper around gossip, Today, Try and the notices (two lines, marked `R15-C`) |
| `screens/Service.tsx` | `PeekJumpIn`: the Bar chip beside the existing one (marked `R15-C`) |
| `screens/HandsOnShift.tsx` | `readShiftPalette` instead of `readPalette`, and a theme listener (marked `R15-C`) |
| `canvas/RestaurantView.ts`, `canvas/floorPalette.ts` | a view keeps its own palette (set as the module palette each frame), re-read on a theme flip; `look: "light"` |
| `lib/postcard.ts` | the room and the win picture keep the light look |
| `screens/planning/MenuMatrix.tsx` | class names on its SVG parts (the light colours stay as attributes) |
| `screens/paths/StarsTab.tsx`, `screens/planning/MenuMatrixPanel.tsx` | decorative glyphs out of the a11y tree |
| `scripts/probe.mjs`, `scripts/type-audit.mjs`, `package.json` | a dark pass (`FP_PROBE_THEME`, `FP_AUDIT_THEMES`); `audit:large` runs it |

### Settings, motion, sound

One new row (Appearance). Nothing animates on a theme change and nothing makes a sound.

### Checks (built dist)

- **Main JS 165.08 → 166.14 kB** (+1.06; budget 2 kB): `lib/theme.ts`, the setting, the Appearance row's import, the
  `.morning` wrapper. Lazy: `RestaurantView` 45.38 → 45.84, `Service` 28.27 → 28.59, `MenuMatrixPanel` 6.96 → 7.37,
  `SettingsBody` 7.66 → 7.82, `postcard` 10.67 → 10.75; the hands-on palette/sprites shared chunk is now named
  `artPalette` (10.58 → 11.41). Main CSS 163.23 → 171.93 kB (`dark.css` and the new tokens). `theme-boot.js` 1.4 kB.
- **Probe** — a dark pass (`FP_PROBE_THEME`, default "light,dark": the device in dark mode, Appearance on Match device,
  each screen checked to really be dark): ten "-dark" rows added to the baseline, **contrast 0 and contrastLive 0 on
  all ten**, every other count equal to the light row of the same size, 0 errors. Light rows: `contrast` 2/1 → **0**
  everywhere (the Stars hero's stars and the matrix legend's dot, decorative, now out of the count — they failed in
  light too); `underBar` upright phone Normal 30 → 27, Bigger 31 → 37: the morning strip brings the tab content up
  into the first screen, so the Menu tab's chips and toggle (and the Restaurant tab's chips) now sit under the dock at
  arrival — the point of the change. `clipped` 0, `notAtTop` 0 everywhere. Checked against master's own dist probed
  on the same machine the same day (`covered` +4 on three runs of one live screen, `21-service-4x`, was load: a
  re-run gave master's numbers).
- **Type audit**: Normal 129 screens, 0 < 13 px, 0 errors. **`audit:large` now runs Bigger + dark too**, on
  1024×768, 390×844 (phone) and 844×390 (phone sideways): 259 screens, 0 DOM and 0 canvas text < 13 px, 0 errors;
  the three dark rows added to the `audit-large` baseline.
- **Pages CSP**: the build's only scripts are `./assets/theme-boot.js` (classic, same origin) and the module entry;
  no inline script or style (round13.csp passes).
- **Tests** 1,668 → **1,997** (+329 in `round15.c.test.tsx`: 289 of them one dark text/background pair each). The
  whole suite green on a quiet machine; under a load of ~20 on two cores the known slow tests (sim-core pricing,
  handson golden, the sim-empire benchmark and growth run, careerHandsOn) and `round11.loading`'s crash-delete (its
  60 ms wait for a dynamic import) timed out, and passed alone.
- **Balance** (200 seeds): typical 90.0 / balanced 98.5 / cheap 68.0 / premium 99.0 / nohire 0 / learner 98.0 /
  decorator 88.0 — no sim file touched.
- **Playtest** (built dist, `vite preview` 127.0.0.1, Playwright, 390×844 touch and 1024×768 touch; shots
  `scratchpad/shots/r15/C/`): Settings › Appearance › Dark → charcoal page, toolbar colour follows → reload: the first
  frame is already dark (rAF before the first paint: `data-theme="dark"`, body #1b1714; never light) → planning: the
  morning strip swiped with a real touch drag to the next card, tab content at 474 px, no sideways scroll → service:
  the floor at night (pixel check) → phone: the peek's Bar chip → the hands-on bar shift at night → evening → the
  postcard keeps its light look (preview mean brightness 185) → Match device follows the device both ways, live →
  Light on a dark device stays light → Bigger + dark, no sideways scroll. **0 page errors.** Pages build
  (`FP_TARGET=pages`) in a browser, light and dark: **0 CSP violations**, 0 errors.

### Self-attack (what I tried, what held)

- **Money / score**: the theme changes no state; flipping it mid-service and mid-shift only re-reads colours (the
  floor at its next frame, the kitchen at once); the session, the score and the clock carry on.
- **Reload mid-action**: Dark → reload → dark at the first frame; Match device → the device flips while the game is
  open → it follows. A theme picked while the Settings sheet is open survives closing it and a reload.
- **Old settings / old saves**: settings with no `theme` load as Match device; `"purple"` as Match device; saves are
  untouched (corpus test green).
- **Storage blocked**: the boot script falls back to the device (light in the test), no error; picking Dark still
  works for the visit (prefs in memory; test).
- **Storage on a Pages path**: the boot script reads the scoped key, then the unscoped one a page that hasn't migrated
  yet still has (tests for both); it never writes.
- **Junk in the CSS**: an `--art-*` that isn't a colour is ignored (test); a theme token can't be overridden through
  `--art-*` (test).
- **Offline**: the boot script is a static file in `assets/` like the chunks; if it ever failed to load the page
  falls back to `lib/theme.ts` at start (a light first frame for a dark choice, once).
- **The postcard / win picture**: drawn light whatever the theme (pixel check; code reads the light fallbacks).

### Left out, and why

- **Canvas contrast is reasoned and spot-checked, not measured**: the probe judges DOM text; canvas labels in dark
  were checked by eye on every canvas screen at four sizes (floor chips are cream on charcoal or charcoal on cream;
  the kitchen keeps its light inks on purpose).
- Plates, cups and table settings on the floor are drawn in `--paper`, so in dark they are dark crockery; the decor
  items (rugs, panels, plants) keep their daytime colours. Both read fine; an artist may want night versions.
- The illustrations (title shopfront, goal explainer, the plate) keep their own colours: they are pictures.
- The Today card's "Today" kicker is hidden in the phone strip (each row is a card of its own there).
- The Friends card's Hide wrap (R14-10) and the 640×400 Decorate tab were verified, not changed.

## Round 15 — A: a decision every day (the day's special and the emergency order)

Round 14 said days 6–30 needed a sim lever. Two opt-in sim rules (sim-core `src/special.ts`; SIM-NOTES "Round 15 — A")
and the screens that use them.

### On screen
- **Today card** (`components/TodayCard.tsx`, lazy, with `lib/special.ts`): from Day 2 on an owner's planning
  morning, "Today's special" comes first: up to three dish chips (`role="radio"`, 44 px, one thumb) plus **None**,
  ranked by `specialPicks` with one "why today" line (a regular's VIP order, an ingredient on its last day, slow sales
  yesterday, the best margin on the mains, in season, and "a busy Saturday" / "extra people about" from the calendar
  and event footfall). Warnings in the same slot: a tired (third day) or stale (fourth+) board, or too few plates in the
  larder ("it would sell out early"). Once picked: "day N on the board" and the board price — **Menu price £x** or
  **Board +10% · £y** (offered while her price isn't already over the guests' leeway). Hidden in a daily challenge
  (the challenge scores the plain game; D's sweeps are untouched) and, like the card, in a career.
- **Menu tab**: a green "Today's special (+10%)" pill on the dish's row.
- **The "nothing can be cooked" stop** (F, R14): a real third choice first — **Rush a delivery in and open · £x**
  (sim-core `emergencyPlan` for the dishes at risk, scaled to the van's room; the text says how many portions and that
  the van takes 120 a day). F's "Restock for tomorrow and close today", "Change the menu" and "Open anyway" stay.
- **Stock warning** (morning): "Rush some in for today · £x" beside the one-tap order for tomorrow; its line now says
  tonight cooks from the shelf "unless you pay extra for an emergency order" (glossary term).
- **Stock tab**: "Need it tonight?" — the plan's lines, the premium in pounds and per cent, the van's room left, one
  button through the usual spend guard; afterwards "The van has been: N portions…".
- **Evening**: one honest line under Best/Worst dish — "Today's special, the Fish & chips: sold 18, against about 11
  on an ordinary day (£64 over its food cost, at +10%)." plus "People noticed it sell out" / "Not many takers" /
  "Too many days in a row" when the sim moved popularity; "never made it onto the board" when the larder couldn't make
  one. A review of the special says "(today's special)". The sums' footnote names the morning's rush delivery and its
  premium.
- **Voices** (new keys only): gossip `specialSoldOut` (replaces "ran out" when the sold-out dish was the special and
  sold ≥ 6), `specialHit` (≥ 1.5× its usual), `specialStale`; the rival's `specialPosts` (any personality, after a
  sell-out or a hit, not on a bad night); a VIP row says "It's today's special too."
- **Glossary**: `special`, `emergency` (emergency order).

### Paths
Owner-only: the special and the van act on the player's own restaurant (`GameState`), including the flagship in
Empire and the Stars restaurant (set-menu/tasting guests order the set and ignore the board). Empire sites are
sim-empire aggregates with no dish-level menu, so there is no group-wide special. Career: the AI owner never uses
either; the handover starts without them. Daily challenge: hidden (above).

### Left out
- The mid-service "runner" call: it would need a service-screen control in B's `Service.tsx` and a delayed-delivery
  tick hook; not done cleanly this round.
- Planning commands aren't autosaved until the phase changes (as before for every planning command): a reload in the
  morning forgets an unsent special or a rush order — and refunds it, since cash and stock revert together.

### Numbers
- Main chunk 165.08 → **167.06 kB** (+1.98: Planning's rush choice, StockWarning's button, the Menu pill, two
  glossary terms, the sim door's exports, the help scroll). Lazy: TodayCard 4.27 → 9.90 kB (+0.87 kB css), StockTab
  5.77 → 7.15, Evening 31.27 → 32.37, voicesData 59.97 → 62.05, sim-core 141.22 → 149.38.
- Tests: sim-core `round15.special` 17, game `round15.a` 11 (all packages 1,697; `round11.loading`'s two crash-page
  tests fail on master `8eb6b8e` too in this environment).
- Type audit normal and large: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- Probe (two full runs): `clipped` and `notAtTop` 0 everywhere. The first run had `notAtTop` 1 on upright phones
  (`14-planning-help`: after the Decorate walk, opening "What do I do?" left the page part-scrolled because the
  morning card is taller); opening the help now scrolls to the top. Raised to the higher of the two runs, all from the
  taller Today card and stock warning: `covered` on desktop/tablet (the special's chips and the rush button passing
  under the status bar in the scrolled menu-matrix and Empire map shots) 1280 5→14 / large 8→23, 1024 12→16 / 13→17,
  768 33→45 / 31→38; `underBar` (chips below the dock at capture, reachable by scrolling) 844×390 22→34 / 15→31,
  1280 large 31→37, 1024 large 9→13. The better counts were left as they were.
- Playtest: `scratchpad/r15a/playtest.mjs` on the built dist, 390×844 touch and 1024×768 touch, shots in
  `scratchpad/shots/r15/A/`, 0 page errors.

## Round 15 — B: calls during service

Service was watch-or-jump-in. Now she can make five **manager's calls** while the floor runs, each a sim command
(`MANAGER_CALL`, sim-core `calls.ts`) with a visible cause, a cost shown before she taps, and a cooldown:

| Call | Cause on the floor (why now) | Cost shown on the button | Limit |
| --- | --- | --- | --- |
| **Comp** a dish ("Comp Table 3's Lasagne") | the table has waited 35+ min for food or its patience is under 40; an amber "waited N min" pill under the table | "Comp it · £9.50" (the priciest plate comes off their bill); they get patience back and rate it kinder | once a party; 40 min between comps |
| **Push** the kitchen | 3+ orders waiting for a free cook; a pill at the pass | 50 % faster for an hour, plates rougher (−2), chefs a little more tired | one kitchen call at a time, then 90 min |
| **Ease off** the kitchen | a quiet rail, nobody queueing, a chef at 40+ fatigue | 40 % slower for an hour, plates a touch better, chefs rest a little | shares push's cooldown |
| **Send** someone **home** | a quiet floor and another of their role still on | "Send home · saves £34" (paid at least 40 % of a shift); says who covers if nobody is left | not in the first or last hour; staff calls share an hour's cooldown |
| **Call** someone **in** | 3+ parties queueing or 5+ orders waiting for a cook | "Call in · £48" (rest of the shift at time and a half), here 30 min later, a mood dent | before 19:30; once a person a night |

At most 12 calls a night. No call draws on the RNG. The pill at the pass also says "Pushed · 40 min" while one runs.
**86** stays as it was (the existing 86 row in Manager's actions); I didn't add "bring it back" — the other four make
better decisions and it would need the arrival plan rebuilt mid-service.

### On screen
- **Phone (upright)**: the peek's one-urgent-thing slot shows a call prompt (amber, "Table 3 has waited 35 min for food
  (patience 31) · Call?") when no problem card is waiting; tapping it opens the sheet at half on that call's row,
  focused, whose button carries the cost. The **Manager's calls** card is the first card in the sheet's body (after any
  problem cards): calls the floor is asking for, then Kitchen (Push / Ease off, or "Pushed until 19:30"), then
  "Send someone home, or call someone in" (folded). Every button is 44–48 px; rows wrap their button under the words.
- **Tablet / desktop**: one prompt card in the side column under the clock and speeds (cause, call, cost; **[Comp it · £9.50]**
  **[Not now]**), and the calls card beside the floor under the live summary.
- **One prompt at a time**, never paused for, only at 1× and 2× — at 4× (and in a career watch) there's no prompt, the
  card still lists every call. "Not now" moves to the next call for the rest of the night (UI memory).
- **Hands-on**: the Service screen isn't on screen while she's on a station; the Jump in card says "Manager's calls
  wait while you're on a station; anything running carries on."
- **Live co-op**: the guest's HUD line says "Alice pushed the kitchen: plates come faster but rougher for 40 more min."
  (COOP-NOTES "Round 15 — B"); a guest can't make a call.
- **Evening**: "What happened today" has one line per call in order, with the time and what it did ("🧾 Comped Table
  3's Lasagne (£9.50 off) · 18:05 — They stayed, paid £31 and rated it 4★."; "🔥 Pushed the kitchen for an hour — 16
  plates went out, average quality 69."; "🏠 Sent Noah home — Saved £34 in wages."; "📞 Called Sam in — Arrived at 18:30.").
- Glossary: **push** (with **comp**, which existed).

### Where the code lives
| File | What |
| --- | --- |
| `sim-core/src/calls.ts` | offers (`callOffers`, `topCall`), `applyCall`, `callsSystem` (arrivals, outcomes), evening lines |
| `sim-core/src/commands.ts` | the `MANAGER_CALL` handler in its own marked block |
| `sim-core/src/{types,constants,validate}.ts` | `CallsState`, `Staff.shiftCall`, `Customer.compDish`, `DayResult.calls`; `CALLS`; the schema |
| `sim-core/src/{util,engine,systems/finance,kitchen,payment,staffMood,stats}.ts` | one guarded line each: who's on the floor, the first service system, wages, plate quality, the comped plate's price, worked-today, the evening lines |
| `sim-core/src/strategies.ts` | `caller`, `caller-<kind>`, `spam-<kind>`; `pickCall` |
| `game/src/screens/ServiceCalls.tsx` + `calls.css` | the card, the prompt (peek and tablet), floor markers (Service chunk) |
| `game/src/screens/Service.tsx`, `canvas/RestaurantView.ts` | wiring; the call pills; staff drawn from who's really on |
| `game/src/screens/Evening.tsx` | the call lines |
| `game/src/lib/coop/realtime.ts`, `screens/CoopLive.tsx` | `cl`/`cc` on the floor message; the guest's HUD line |

### Opt-in, proven
A game that never calls never has `calls`, `shiftCall` or `compDish`; `callsSystem` returns at once; every guarded line
is a no-op. `round15.calls.test.ts` pins a SHA-256 of four 21-day games and a ticked service against the hash the same
code gives on master 8eb6b8e. Every shipped strategy is call-free (tested); balance rows exact.

### Numbers
- Balance at 200 seeds (Normal, 365 days): typical 90.0 / balanced 98.5 / cheap 68.0 / premium 99.0 / nohire 0 /
  learner 98.0 / decorator 88.0 — exact. `caller` 87.0 % (median final cash £47,305 vs typical's £38,088; covers 91.8
  vs 91.4); the sweep and what it means are in CONTENT-NOTES "Round 15 — B".
- Tests 1,668 → 1,692 (+24: sim-core `round15.calls` 16, game `round15.b.calls` 8). Two `round11.loading` tests
  ("a crash on the title…", "a crash while a game is open…") fail here and fail the same way with this branch's
  changes stashed (master's code, today's date), so they are not from this round.
- Main chunk 165.08 → 165.35 kB (+0.27: the sim door's call exports, the **push** glossary entry). Everything else is in
  the Service chunk (ServiceCalls + calls.css) and sim-core (calls.ts).
- Probe: targets/terms back at baseline once the in-button glossary term on "call someone in" went (it counted as a
  small target). The tablet prompt card sits under the clock card, not above it (above, it moved the speeds when it
  went at 4×). **Re-baselined** `covered` for 1280×800-large 8 → 12 and 768×1024-large 31 → 36, both on
  `21-service-4x` only: at large text the side column is taller by the calls card, and when a problem card lands at
  its top during the 4× capture the browser's scroll anchoring scrolls the column, so the speed buttons sit above the
  column's top edge (the probe finds the header or the floor at their centres). They are scrolled out of the column,
  not under anything; normal text and every phone run are unchanged.

- Playtest (built dist, `vite preview` on 127.0.0.1, a day-26 typical save): 390×844 touch and 1024×768 touch — a
  prompt appears at 2× with its cause, the phone's peek opens the half sheet on the call's row (button 44 px, the
  cost on it), the tablet card commits with "Ease off", Push from the panel, the staff calls unfold (four rows at
  1024), a reload mid-service comes back to service, 4× shows no prompt, Skip to evening shows the call line ("🔥
  Pushed the kitchen for an hour · 13:25 — 16 plates went out, average quality 69."); 0 page errors, no sideways
  scroll, no call button under 44 px, no text under 13 px. Type audit normal and large: 129 screens each, 0 text
  under 13 px, 0 errors, within baseline.

### Self-attack
- Money: a comp only takes money off a bill; send-home saves at most 60 % of a shift (paid ≥ 40 %), never more than not
  rostering them; call-in costs 1.5×; push/ease cost nothing in cash. spam-* rows (CONTENT-NOTES) all lose to typical.
- Reload mid-call: a mid-service save with a push running and a call-in on the way reloads byte-identically and plays
  on identically (test); a comped party keeps its dish off the bill across the reload.
- Old saves and the corpus load and play (no field required); a hostile save's call kind / ready keys are refused or
  dropped by the schema (test).
- Storage blocked / offline: nothing here touches storage or the network ("Not now" is memory).
- Co-op: a guest message shaped like a call is dropped by `checkResult`; out-of-range `cl`/`cc` are dropped on decode.
- Hands-on: the human's own staff record can't be sent home; calls aren't on screen while she's on a station.

### Left out
- 86 / bring it back (see above). Comp of a set-menu party takes its share of the set price, not a whole dish.
- The guest sees the host's kitchen call as a HUD line, not on the hands-on canvas (F's file).

## Round 15 — D: the book of firsts and records

Reasons to play day 40. Game-side only: no file under sim-* or handson changed (`git diff 8eb6b8e -- packages/sim-* packages/handson` is empty).

### On screen
- **Restaurant tab entry** (`screens/Milestones.tsx MilestonesCard`, lazy): one strip across the tab under the rival and
  regulars — "Book of firsts · 12 of 47 in the book. Closest: A hundred mouths (86 of 100 guests)." and **Open the book**.
- **The book** (`screens/MilestonesBook.tsx`, lazy, a Dialog): the count; **Next up** (at most three she is a quarter of
  the way to or more, closest first, with the real count and a bar); **Records** (best night, busiest night, best-rated
  night with 15+ guests, most guests with nobody walking out, longest full-house run, longest profitable run, best
  hands-on shift, quickest hands-on service, most-loved dish, a regular's whole story); **Years** (one button per
  finished year); then every milestone by group (In the kitchen, Money, People, Reputation, Style, The long game,
  Hands-on, Friends). An earned page shows its day and one line from that day ("Day 18 · Thu 18 Jan · 41 guests, £612
  taken, £214 profit."); an unearned one says plainly what earns it and, where there is a number, how far she is; eight
  are **sealed** ("A page still sealed" + a dry hint) until met; a path's pages only show on that path.
- **47 milestones** (`lib/milestones.ts MILESTONES`). None rewards bad play (a test checks no title or text mentions
  going bust, closing, losing or walking out). "Full house" = twice the seats in guests in one night (there is no
  waiting-time record in the save, so "fastest service" is the hands-on speed score instead).
- **Evening, one slot** (`MilestonesEvening`, under Stock for tomorrow): "New in the Book of firsts: Big night.
  Unlocked: trophy (logo picture)." on a night something went in, else "closest is …"; **Open the book**. On the last
  night of each year (day 365, 730, …) a **"That was year N."** card above it opens **Year N in review**: nights open,
  guests, takings, profit/loss, average night, best and busiest night, the dish they came for, what went in the book that
  year, regulars who joined and who's still on the team from that year's hiring. Also reachable from the book.
- **Earned moment**: one toast ("🎉 In the book: Big night and 1 more", tone good → the existing "good" sound, which
  follows Settings › Sound; the toast follows the Animations switch like every toast). Raised only by the evening's fold,
  only in the evening/event phase, never over a toast already up, at most one an evening. A back-fill never toasts.
- **Rewards** (`lib/milestoneRewards.ts`, cosmetic, nothing bought): Trophy picture (Big night), Heart picture (The
  whole story), Crown picture (A fork in the road), the **Bistro** uniform (The whole crew: dark waistcoat, white shirt,
  long apron in the uniform colour — it dresses the floor, the hands-on sprites and the portraits through the existing
  `uniformPatch`), and a **gold edge** for postcards (Rave night: a "Gold edge" switch in the postcard sheet, on once
  earned). The brand kit lists unlocked ones after the usual choices and says "N more designs come from the Book of
  firsts". The three pictures and the uniform are in `REWARD_MOTIFS` / `REWARD_UNIFORMS`, not in `MOTIFS`/`UNIFORMS`,
  so every default brand (picked by index) is unchanged (test over 400 names).

### Data (store only what can't be re-derived)
`PathMeta.milestones` (`MilestonesMemo`, paths.ts; SAVES.md "Round 15 — D"): the last folded day, the first history day
read, earned ids → [day, one line], the book's own totals (guests, takings, open nights, her hands-on plates, plates per
dish), the two running streaks, the records as `[day, value, extra?]`, and each finished year's numbers. App's
`useMilestonesMemo` (`lib/milestonesHook.ts`, main) imports `lib/milestones` after a day ends (owner games only; not a
challenge, not service) and dispatches `milestonesMemo`; the reducer refuses an older memo, and refuses any memo while
service runs (a fold that resolved after the doors opened re-rendered and autosaved under the floor: the probe caught
the save mark covering the speed controls at 1024×768 Bigger; the hook folds again in the evening). A book key is in the
autosave key, so a new page is saved at once (a reload on the same evening doesn't toast again — playtest).

- **Old saves** back-fill from the history they still have; totals start from `game.stats` minus what that history
  adds; pages earned before the history (or state the history can't date) show **"Before the book began"** and the book
  says so. Year reviews are only built from days the history holds (a year lost past day 400 is not invented).
- **Not farmable**: the sim is deterministic, so a reload replays to the same pages (test); the memo only moves
  forward; a daily challenge never folds (and `milestoneNote` is refused in one). Rewards are cosmetic.
- **Empire**: switching the focused site doesn't reset the book (a site has its own seed); the book counts the nights
  of whichever site is in front of her.
- **Friends**: nothing about sharing or a co-op day is in the save, so `noteFriendMoment("share" | "coop")`
  (`lib/milestonesHook.ts`) earns "Open house" / "Two in the kitchen". **Not wired into E's screens** (ownership): the
  reviewer adds one call after `share()` resolves in `VisitShareCard.tsx` and one when a co-op day ends.
- **Shares**: nothing from the book goes into a share (no count on the visit card either — left for E; a reward picture
  on a logo is just her logo).

### For builder A (the Today card) — `nextMilestoneHint(state, meta)`
`import("../lib/milestones").then((m) => m.nextMilestoneHint(game, meta))` → `{ id, title, text, have, need, group } |
undefined`. One row: the milestone she's closest to when she is at least halfway (`text` = "86 of 100 guests: 14 to go.
Serve 100 guests in all."). Undefined on day 1, in a career, in a challenge, or with nothing close. Pure; lives in the
lazy milestones chunk (already in `DAY` prefetch). The reviewer wires it.

### Numbers
- Main chunk 165.08 → 166.72 kB (+1.64: the hook, two reducer cases, the autosave key, the reward lists in brandCode).
  New lazy chunks: `milestones` 18.66 kB, `MilestonesBook` 10.88, `Milestones` 4.21, `milestones.css` 3.39; Evening
  31.27 → 31.73, BrandTab +0.3, PostcardDialog +0.2. All three in `lib/prefetch.ts` DAY.
- Tests: `round15d.milestones.test.tsx` (12): the list's rules, fold = fold from scratch over 60 days, a replay gives the
  same book, back-fill of a trimmed history, a 420-day game's year 1, save round trip and a damaged book dropped with a
  repair note, reducer forward-only/toast rules/friends note/challenge refusal/autosave key, honest next-up and hint,
  rewards gating and default brands, the entry and the Evening line, sealed pages, every corpus save back-fills.

- Probe (plain dist, ten runs): `clipped` and `notAtTop` 0 everywhere; every count as master except `underBar` on the
  evening — 1280×800 Normal 49 → 50 ("Open the book" sits under the dock at capture) and 768×1024 Normal 22 → 21 (the
  slot moves "Hire →" out from under it); baseline set to those two. Checked per screen against a probe of master's dist.
- Type audit Normal and Bigger: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- Playtest (`scratchpad/r15d/playtest-d.mjs`, built dist, 390×844 touch and 1024×768 touch, 40 checks, 0 page errors):
  an old save back-fills and the entry/book open; the brand kit offers only earned designs (Heart, after "The whole
  story") and says the rest come from the book; the postcard's Gold edge appears once Rave night is earned; a day ends
  with the Evening line; day 365's evening shows one toast "In the book: One year in", the year card and Year 1 in review;
  a reload on that evening shows no second toast; a day-430 save says "before the book began" and its Year 1 review says
  where its numbers start; reduced motion with Animations and Sound off; storage blocked loads the title.

### Left out
- Decor items as rewards: decor is bought through the sim (a free item would be a sim change).
- The visit card's optional count (E's file this round) and the friends wiring (above).
- The year review is a card on the evening, not a dialog that opens by itself (it would stack on the fork, chapter and
  event cards); it is on screen once per year end and always in the book.

## Round 15 — E: Friends — a challenge board, limits on shared space, the co-op gaps

**On screen.**
- **Today's challenge › Friends' board** (intro screen, under "Your best days"; and on the score screen once the score
  is recorded). A card: the honest label ("What each friend's game reported for the day's challenge. Nobody checks a
  score; ones that can't be real are left out."), a day stepper (‹ Today › back through the last seven days), the rows
  best first (nickname, "(you)", ✓ when the goal was met, the score), "N scores left out: …" when any were refused,
  then **Join the board** (with the nickname field, the same nickname as Visit a friend) or "You're on the board as
  Sam" with **Leave the board** → **Yes, take me off** / **Stay on**, a one-line status ("Your best is on the board.",
  "Couldn't reach the board: your score goes up the next time it can.", "This link only lets you look…"), and
  **Refresh** (at most one read every 30 s). Nothing at all where there is no db (GitHub Pages, signed out).
- **Settings › Shared space** — only for the artifact's own owner: "Look at what friends have stored" opens a list of
  players (nickname, or "No nickname"; "(you)"), each document's kind and size, flagged ones bordered and first with
  "(too big)" / "(not the game's)", **Remove…** → **Yes, remove** / **Keep**, a note on what can't be listed, and
  **Look again**.
- **Co-op day, guest side:** "Alice seems to have gone: their game hasn't answered for over a minute. It may be closed,
  or the page asleep." with **Keep waiting** and **Leave** (75 s of nothing from the host's page).
- **Live shift, guest side:** "Alice seems to have gone: their page has left the live shift." with **Back to the co-op
  day**; both sides: "Live play couldn't confirm who your friend is on this page (the platform didn't say who sent the
  messages), so it's the turn-based day." when the platform never vouches for the sender.
- **Visit:** "N milestones reached" under the restaurant's street and day, when the share carries the count.

**Where the code lives.** `lib/challengeBoard.ts` (board: window, ceiling, posting, queue), `lib/boardDoc.ts` (the
document check, sim-free), `screens/ChallengeBoard.tsx`; `lib/coop/limits.ts` (caps, refusals per page session,
cached lists), `lib/coop/space.ts` + `screens/SharedSpace.tsx` (the Settings row) + `screens/SharedSpacePanel.tsx`
(lazy); `state/share.ts` (marker check and cache in `codeOwners`, capped reads and writes, `Me.names`, `milestones`);
`lib/coop/session.ts` (capped host/guest reads and writes, two hosted sessions at most); `lib/coop/realtime.ts`
(`requireAccount`, `unvouched`/`failClosed`, `host: "gone"`, `partnerLeft`); `screens/CoopLive.tsx`,
`screens/CoopShiftGuest.tsx`; `lib/socialLife.ts` (account copy, then name); `scripts/lib/dbRules.ts` (the `fpb`
rules), `scripts/lib/mockClaude.mjs` (`guests`, `unvouched`). Design and the declaration: COOP-NOTES "Round 15 — E";
storage keys: SAVES "Round 15 — E".

**Settings.** One row, owner-only (above). No motion added; no sound.

**Accessibility, phone.** Every board and panel control is a 44 px button or input (checked in the playtest); the day
stepper's arrows have labels ("The day before", "The day after"); the day name is a polite live region; statuses use
`role="status"`. No sideways scroll at 390×844, 844×390 or 1024×768 with the board, the joined state and the Shared
space panel open. Phone CSS needed nothing new in `phone.css` (the board is a column card; the panel's rows wrap).

**Numbers.**
- Tests: 1,668 → 1,692 (+24, `round15.friends.test.tsx`; the Round 14 level-table test gains the `fpb` column).
  `round11.loading` "a crash on the title … Delete" fails on this loaded machine (load ≈ 20) on the untouched base
  too: it waits 60 ms for the lazy social clean-up chunk to import; it passes on a quiet machine. Nothing deleted.
- Main chunk 165.08 → 165.15 kB (+0.06 kB: chunk-map entries; no main-chunk code). New lazy: `ChallengeBoard` 22.5 kB
  (the board plus the challenge library both challenge screens share, which Vite now splits here), `SharedSpacePanel`
  3.1 kB, `space` 1.5 kB; `SettingsBody` gains the owner check's row.
- Type audit normal and large: 129 screens each, 0 text < 13 px, 0 errors, within baseline.
- Probe: `clipped` 0 everywhere, `notAtTop` 0 on the second run. Both runs flagged `covered` on 1024×768-large (17 vs
  13) and 768×1024-large, on Empire, service and Decorate screens this round doesn't touch; the untouched base build
  (8eb6b8e), probed on the same machine at the same load, gives the same 17 and a `notAtTop` of its own. Not
  re-baselined (no change of ours explains it).
- Balance (200 seeds): typical 90.0 / balanced 98.5 / cheap 68.0 / premium 99.0 / nohire 0 / learner 98.0 /
  decorator 88.0; `git diff 8eb6b8e -- packages/sim-* packages/handson` is empty.

**Playtest** (`scripts/playtest-r15e.mjs`, the built dist on `vite preview` 127.0.0.1, the rule-enforcing mock, touch
at 390×844, 844×390 and 1024×768; 0 page errors): friends' rows written as themselves; Mallory's impossible score and
a padded board document left out with "1 score left out"; Mallory can't rewrite Bob's row; a Viewer can't post; Join
posts Alice's best and ranks her; a reload writes nothing; Leave deletes her row; the owner's Settings shows Shared
space, flags Mallory's 195 kB marker "too big", Remove deletes her marker and row and nobody else's; a Contributor sees
no row; a build with no Claude link shows no board; (1024) the host closes the tab mid co-op day and the guest is told
"Alice seems to have gone" after 90 s (75 s rule plus the mock's polling), Keep waiting puts it away.

**Self-attack** (hostile Contributor "Mallory", hostile Viewer "Viv"):
- Score: a post over the day's ceiling, from another scenario version or another build's fingerprint → left out and
  counted; 9+ days, non-integer fields, wrong kind → the document refused whole; Bob's row rewritten or deleted by
  Mallory → refused by the rules; a Viewer's post → refused, not queued. A score is still self-reported (S14-6 stands):
  editing one's own localStorage best up to the ceiling shows; the label says what it is.
- Space: a 200 kB marker → its owner can't be found, everyone else's codes still open, the marker list is read once per
  20 s; a 100 kB snapshot → refused and never fetched again this session; 5,000 review keys → that review refused;
  oversized writes by the game itself → refused before sending; a third hosted session → the oldest ended. The owner's
  panel removes what the rules let it; a Contributor's remove is refused.
- Reload mid-post: nothing pending is lost (pending is written only on a failed post; the next open re-posts the best).
  Offline: one queued post, one retry on the next open, another only on `online`. Storage blocked: Join works for the
  visit (on/off and the queue can't persist), the board still reads. Old saves: nothing in the save changed; a private
  record without `names` reads as before.
- Live: a sender with `by` null is never pinned; six of them end live play with the clear line; a `guest: true`
  sender gets in only as the lobby's named account; the host's page leaving the room reads "gone".

**Left out.**
- Display names (`profile` scope): decided against (COOP-NOTES "Names").
- A query can't skip a document by id, so a stuffed board or marker is still downloaded once per read; reads are on
  tap or once per 20 s, never in a loop.
- The owner can't list snapshots or co-op session documents (unknown collection names) nor junk at paths the game
  never uses inside a player's subtree.
- Matching a deleted account-only game by name works only for shares made or updated from this round on.
- The real platform: whether `Sender.by` is ever null for a Contributor (now fail-closed either way), the rules with
  two real accounts, `isOwner()` on the published artifact.

## Round 15 — F: Hands-on shifts worth mastering

### What's on screen
- **Levels** (Trainee / Line / Head, per job). The shift bar names it ("Your shift · On the pass · Line"). Line opens
  with ★★ at Trainee and Head with ★★ at Line, per job, from any shift or practice. What changes is what the shift
  asks: mods on slips (a red "!" on the slip; "no onions" is a red mark the knife must pass; a nut-free plate travels
  alone; a small or large glass has its own line), a garnish tap at the pass, at Head a second pan (two tickets for the
  same pan at once), layered pours (let go on line 1, hold again to top up) and bigger trays; tighter timing windows.
  HANDSON-NOTES "Round 15 — F" has the table.
- **Rhythm.** Clean tickets in a row show as "STREAK n" in the HUD (desktop) or "×n" under the points (phone strip); a
  miss is said in five words or fewer on the canvas banner ("It said no onions!", "Food cooled on the pass") and read out
  through a polite live region; every fifth clean ticket gets the "good" sound and a buzz (Settings › Sound and Buzz).
- **Pause card** at a level (replaces the PAUSED badge): the streak, "What's cost you so far" (late · wrong mod ·
  dropped · off the timing), the personal best at this level, and **Play at …** for another unlocked level (saying the
  shift's score starts again). This is also where an owner who jumps in changes level.
- **Practice kitchen** card on My shift: Cook / Serve / Bar, Trainee / Line / Head (any level, locked or not), a table
  of bests, **Practise … at …**. Practice is a full-window three-minute shift on the handson fixture (its own tables,
  tickets and AI colleagues): nothing reaches the restaurant. It ends (or **End practice**) on a card with the stars,
  the shift lines with "Best streak" and "What cost you", **Try next time**, "X is open now" on an unlock, and Again /
  Try next level / Done. Under it: **Your real shifts** (the unlocked levels) and what opens the next.
- **Slow-motion first run.** The first time a mechanic runs on this device (red mark, garnish, second pan, glass size,
  layered pour, allergy plate) the whole shift — and the restaurant's clock with it — runs at 0.4× with a one-line
  callout ("Slow motion · New: a red mark means leave it out — let the knife pass it.") until that action is done.
  Practice or a real shift alike; no page of how-to text. Seen flags use the onboarding prefix, so the account mirror
  carries them.
- **Live co-op** shifts (host's jump-in with a partner, the guest) play the shift as it was before levels: no level, no
  mods, no streaks (the session never gets `level`). New levels are solo-only.

### Where the code lives
`packages/handson/src/levels.ts` (rules, mods, rhythm, breakdown), hooks in `session.ts`/`bot.ts`/`hints.ts`/
`render.ts`/`score.ts`; game: `screens/handsonLevels.ts` (bests, unlocks, chosen level, seen mechanics),
`screens/HandsOnShift.tsx` (level, slow motion, pause card, bests), `screens/PracticeShift.tsx` (lazy),
`screens/career/MyShift.tsx` (`PracticeCard`), `screens/handson-levels.css`; `PathMeta.handsOnBests` +
`saveCheck` + reducer `handsOnBests`; App passes `bests`/`onBests` (marked R15-F).

### Saves and storage
Bests per job and level (points, stars, longest streak) live on the device (`full-plate:handson:bests:v1`, through
`lib/storage.ts`) and in the save (`PathMeta.handsOnBests`, optional; saveCheck takes only the nine keys and in-range
numbers). Screens show the better of the two. The level picked for real shifts is a device preference, clamped to
what's unlocked. A zero-point shift records nothing. Storage blocked: the visit remembers (memory), the save still
carries the bests.

### Numbers
- Main chunk 165.08 → **165.38 kB** (+0.30: the reducer's `handsOnBests` case and App's two props). Lazy:
  `HandsOnShift` 18.86 → 22.83 kB (+0.95 kB css `handson-levels.css`), the shared renderer chunk `HandsOnHowTo`
  106.11 → 116.91 kB (handson `levels.ts` and its hooks), new `PracticeShift` 11.69 kB, `MyShift` 17.75 kB (the
  practice card). Practice is not in `lib/prefetch.ts` DAY (it is optional and career-only; offline, its chunk shows
  the "Couldn't load this part" card with **Back to My shift**, nothing else is affected).
- Tests: handson 107 → 128 (`levels.test` 12, `levels.golden` 9), game +9 (`round15f.handsOnLevels`). The one red game
  test, `round11.loading` "a crash on the title lists every game…", fails the same way with my game changes stashed
  (the R14 review's Delete-last order), so it is not this branch's.
- Golden scores: without a level chef 437 / server 361 / bar 647 (unchanged). Per level (the same 90 s script, the
  level's practice busy-ness) chef 467 / 436 / 462, server 403 / 672 / 663, bar 703 / 695 / 717; each also replays
  from its recorded inputs byte for byte.
- Bot calibration (180 s practice, 4 seeds, `skill 0.7 pace 0.8`): chef ★★ at every level (≈ 820 / 748 / 1,043
  points), server and bar ★★★ (the fixture's front of house was already generous to the bot before levels).
- Type audits normal and large: 129 screens each, 0 text < 13 px, 0 errors, within baseline. Balance (200 seeds): no
  sim file changed (`git diff 8eb6b8e -- packages/sim-*` empty); typical 90.0 / balanced 98.5 / cheap 68.0 / premium
  99.0 / nohire 0 / learner 98.0 / decorator 88.0, exact.
- Probe: every count within baseline except `covered` on `21-service-4x` at 1024×768 and 768×1024 Bigger (+4, +5:
  the service panel scrolled under the header at the 4× capture). **Master's own build (`8eb6b8e`, built in the
  scratchpad) gives the same +4 / +5 on this machine under the same load**, so it is the capture's timing, not this
  branch; the baseline is not raised. `clipped` and `notAtTop` 0 everywhere. The practice overlay and the pause card
  are not on the probe's walk (they need a career shift); the playtest covers them.

### Playtest (built playtest dist, `scripts/playtest-handson-r15.mjs`, 390×844 phone touch and 1024×768 touch)
New career game (apprentice chef) → My shift → Practice kitchen: Cook at Line (the red-mark callout in slow motion),
Bar at Head (the layered pour in slow motion), Serve at Line (the nut-free plate) — each to its end card with the
breakdown, best streak and "Try next time"; the bests table fills; then the real shift names its level and the pause
card shows. 0 page errors at both sizes. Shots in `scratchpad/shots/r15/F/`. The first run found the practice clock
frozen: the overlay was `aria-modal="true"`, which (lib/modal) holds every shift's clock; now `aria-modal="false"`.

### Red team (tried on my own feature)
- **Money / score.** Practice dispatches nothing but bests (no `sendResults` to the game, no `onScore`): the career
  sim never sees a practice shift. A level's quality is execution × ceiling with only down-multipliers (golden test:
  never above the ceiling); a second pan plates two real tickets at one cook's quality; a pair's drop costs both. Combo
  points only move stars, which the career clamps 0..3. Switching level mid-shift restarts the shift's score (can only
  lower what the career sees). Slow motion slows the restaurant's ticks with her, so it buys no time.
- **Reload mid-action.** The session isn't saved (as before): the shift resumes at the hour with a new session at the
  chosen level; bests reach the device at most every 10 s and the save at the end. Mid-practice: the practice is gone,
  nothing else changed.
- **Old saves / forged saves.** No `handsOnBests`: loads (tested); a forged key, a 4-star or negative best: refused.
  A hand-edited device table is cleaned (`cleanBests`); unlocking Head by editing it only makes her shifts harder.
- **Storage blocked.** Bests and seen-mechanic flags live in memory for the visit (tested); the save still carries the
  bests. **Offline:** practice's chunk may be missing → the chunk card with Back.
- **Co-op.** A shift with `remote` never gets a level (tested): mods and pairs never reach a host's sim through a guest.

### Left out
- Owner path has no practice card (the brief asks for My shift); owners pick a level from the pause card.
- The phone kicker truncates the station name ("Line · Your shift · Sides · Dessert…"): the level goes first so it
  stays visible.
- Bar parity is depth (mods, layered pours, a three-glass tray, its own practice); where the bar is reachable from the
  owner's floor is C's chip.
