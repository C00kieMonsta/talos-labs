# Home v2, design "split": the check-up panel left, the chat right

Mock: `apps/desktop/qa/mock/split/index.html?s=<state>` (states: ready, diagnosing, result, result-free, working, done, chat, chat-writing, chat-thinking, no-ai, watch). Shots: `docs/mocks/home-v2-split/<state>-<scheme>-<width>.png`, rendered by `cd apps/desktop && pnpm exec tsx qa/mock/split/shot.ts`.

The idea in one line: the window is two panes. The left pane (55 percent at 1100 and above) is the check-up panel, the stage, one card on paper with a warm head band. The right pane (45 percent) is the chat, the companion, with its own scroll and its own composer. At 900 they stack, the panel first, the chat under it with a sticky composer. Linear with an issue on the left and the activity on the right. The chat never contains the panel; the panel never depends on the chat.

## 1. The screens at 1100 x 700

Strip (52 px): the spiral mark and "Talos Labs" left, the gear right. While diagnosing the gear becomes "Stop".

### READY (`?s=ready`)

```
┌ Talos Labs ──────────────────────────────────────────────────────────── ⚙ ┐
│ ┌─ band ──────────────────────────────────┐ │ ◎ ASK TALOS                 │
│ │ Let's check your Mac.           (spiral)│ │ ◎ Hello. Tap Check my Mac   │
│ │ I'll look at your Mac's safety settings │ │   and I'll look at your     │
│ │ and fix what I can. Nothing leaves your │ │   settings.                 │
│ │ Mac.                                    │ │   You can ask me things     │
│ ├─────────────────────────────────────────┤ │   here at any time.         │
│ │ [ Check my Mac ]                        │ │                             │
│ │ About a minute. You can stop at any time│ │ (What will you read?)       │
│ └─────────────────────────────────────────┘ │ (Does this leave my Mac?)   │
│                                             │ (Your week)                 │
│                                             │ ( Ask me, or tell me… ⬆ )   │
└─────────────────────────────────────────────┴─────────────────────────────┘
```

### DIAGNOSING (`?s=diagnosing`)

```
│ ┌─ band ──────────────────────────────────┐ │ ◎ I'm reading your Mac now. │
│ │ Checking your Mac.                   3  │ │   It takes about a minute.  │
│ │ Reading 17 areas. 9 of 17 done.  found  │ │   Ask me things while I     │
│ │ ━━━━━━━━━━━━━━━━━━━━━━━━░░░░░░░░ so far │ │   work.                     │
│ ├─────────────────────────────────────────┤ │                             │
│ │ ⛔ Disk lock        1 to fix ✓ Login items│ │                             │
│ │ ⚠ Firewall         1 to fix ✓ Backups   │ │                             │
│ │ ✓ App and system protection ✓ Browser…  │ │                             │
│ │ ◌ Screen lock               ○ User acc… │ │ (What are you reading?)     │
│ │ ○ Password settings  ○ Open network…    │ │ (Does this leave my Mac?)   │
│ │ 🔒 Nothing leaves your Mac. I read      │ │ ( Ask me, or tell me… ⬆ )   │
│ │    settings, never your files.          │ │                             │
```

The count in the band is the urgency: it rises as areas settle (3 found so far), in `--sev-critical-fg`. The bar is the accent gradient with a slow shimmer (none under reduced motion). The 17 areas are two columns of 34 px rows: a tick (`--success-fg`) when read and clean, the critical or warning icon with "1 to fix" when something was found, the spinner on the area being read, a hollow dot for the rest. Order is the pacer's reveal order.

### RESULT, licensed (`?s=result`)

```
│ ┌─ band ──────────────────────────────────┐ │ ──────── Today ────────     │
│ │ 8 things to fix. Your Mac: Poor.  (40)  │ │ ◎ Since last time: 2 fixed, │
│ │ ⛔ One of these is urgent.         ring  │ │   1 new.                    │
│ ├─────────────────────────────────────────┤ │   I found 8 things. One is  │
│ │ ☑ ⛔ Your disk is not locked  I'll show you where │   urgent: your disk is not  │
│ │ ☑ ⚠ The firewall is off                 │ │   locked.                   │
│ │ ☑ ⚠ An update is waiting   I'll show you where   │   Tick what you want done   │
│ │ ☑ A shared folder has no password  needs a choice│   on the left, then tap Fix │
│ │ ☐ Your Mac has no backup       Leave it alone    │   these for me.             │
│ │ ☑ Anyone nearby can send you files      │ │                             │
│ │ ☑ Your Mac answers strangers on the network      │                             │
│ │ ☑ App Store apps do not update on their own      │ (What is urgent?)           │
│ │ 🔑 macOS asks for your password once. I never see it. │ (What did you check?)  │
│ │ [ Fix these for me ]                    │ │ (Your week)                 │
│ │ Details                                 │ │ ( Ask me, or tell me… ⬆ )   │
│ └─────────────────────────────────────────┘ │                             │
```

The band holds the headline (26/600), the urgent line in `--sev-critical-fg` with the octagon, and the score ring (64 px, the gradient arc of DESIGN-WARMTH section 3, the value inside). The rows are DESIGN-SIMPLE section 3's one list, in severity order. The primary reads "Show me where" when only pane rows are ticked. One "Details" link under it.

### RESULT, free (`?s=result-free`)

Same band. Three ticked rows (001, 002, 010), then five locked rows: the lock glyph in `--fg-tertiary`, the text in `--fg-secondary`, no checkbox, no note. Under them, indented to the row text: "5 more in the full version. Unlock". Unlock opens the licence field in place (42 px, "Paste your licence key", then "No key yet? Buy a licence, €24 a year."). The password line, the primary and Details follow. A valid key redraws the rows with the locks gone and ticked. The mock shows the field open; in the app it is closed until Unlock is tapped, which keeps the primary above the fold at 700.

### WORKING (`?s=working`)

```
│ │ Fixing 4 things.                 2 of 4 │ │ ◎ … Working on it. macOS    │
│ │ macOS asks for your password once.  done│ │   will ask for your password│
│ │ I never see it.                         │ │   once.                     │
│ │ ━━━━━━━━━━━━━━━━░░░░░░░░░░░░░░░░        │ │                             │
│ ├─────────────────────────────────────────┤ │                             │
│ │ ✓ The firewall is off              done │ │                             │
│ │ ✓ Anyone nearby can send you files done │ │                             │
│ │ ◌ Your Mac answers strangers…   working │ │                             │
│ │ ○ App Store apps do not update…         │ │                             │
│ │ ─────────────────────────────────────── │ │                             │
│ │ ✓ Getting ready                         │ │                             │
│ │ ◌ Fixing 4 things · your password       │ │ (What did you check?)       │
│ │ ○ Checking it worked                    │ │ (Your week)                 │
│ │ Then the 4 that need you, one at a time.│ │ ( Ask me, or tell me… ⬆ )   │
```

The primary and the link are gone. The ticked batch rows are a plain list with a state word (done in `--success-fg`, working in `--accent`, "did not change" in `--fg-secondary`). The activity rows of `ACTIVITY.rows` sit under a hairline. macOS asks once, at "Fixing 4 things · your password".

### DONE and the walk (`?s=done`)

```
│ │ Done. 3 things fixed.            1 of 4 │ │ ◎ … Done. 3 things fixed.   │
│ │ Now the 4 that need you, one at a time. │ │   One did not change; I'll  │
│ │ ━━━━━━━━━━━━━━━━━━━━━━━░░░░░░  with you │ │   show you where when we    │
│ ├─────────────────────────────────────────┤ │   get to it.                │
│ │ ✓ The firewall is off              done │ │   Now the 4 that need you,  │
│ │ ✓ Anyone nearby can send you files done │ │   one at a time. The first  │
│ │ ✓ Your Mac answers strangers…      done │ │   is on the left.           │
│ │ ⓘ App Store apps do not…   did not change│ │                             │
│ │ ┃ 1 of 4 · needs a choice               │ │                             │
│ │ ┃ A shared folder has no password       │ │                             │
│ │ ┃ Anyone on your network can open it.   │ │                             │
│ │ ┃ The folder: Public.                   │ │ (What's next?) (Check again)│
│ │ ┃ (•) Add a password  ( ) Stop sharing it│ │ (What did you check?)       │
│ │ ┃ [ Add a password ]   Do this later    │ │ ( Ask me, or tell me… ⬆ )   │
```

The walk card is drawn inside the panel under the settled rows: a card on paper with the 3 px severity cue on its left edge, the step count, the headline (16/600), one line of why, the choice as radio rows when the step needs one, its own primary, one "Do this later" link. Each card is one macOS dialog at most. A batch row that did not change and has a pane becomes a show card in the walk. The accept card (a row's "Leave it alone") takes the same slot: "I can stop asking. Your Mac stays at risk until it's done.", primary "Leave it alone", link "No, keep asking". When the last settles the band reads "6 fixed, 2 still open." / "I'll keep checking from the menu bar.", the open rows stay with "still open" or "left alone", the primary is "Check again", the link "Details" (`?s=watch` shows it).

### The panel's states and transitions

| state | band | body | primary |
|---|---|---|---|
| ready | title, FIRST_RUN.body | one meta line | Check my Mac |
| diagnosing | title, "Reading 17 areas. n of 17 done.", count found, bar | 17 area rows | none (Stop in the strip) |
| result | RESULT.title, urgent line, ring | the rows, locks, unlock, password line | Fix these for me / Show me where, Details |
| working | "Fixing n things.", password line, n of m, bar | batch rows with state words, activity rows | none |
| done | "Done. n things fixed.", "Now the m that need you…", bar | settled rows, the walk card | the card's own |
| closing | RESULT.closing, next-time line, ring | open rows | Check again, Details |

Transitions are the kit's 200 ms crossfade of the panel body, no transform; the band's title changes in place. The bar fills at `--motion-fill` (900 ms). Rows settle one at a time, 240 ms tick then hold. Under reduced motion every change is immediate.

## 2. The chat pane

Head: "ASK TALOS" (12/500, `--fg-secondary`, 0.04em tracking) with the 16 px spiral. Log: `overflow: auto`, padding 20px 24px 8px, content column `max-width: 720px`. Foot: sticky on sand (`--bg-canvas`), padding 8px 24px 16px, gap 10 px.

- Day divider: `--text-meta` in `--fg-secondary` between two 1 px `--border` lines, margin 4px 0 12px. "Today", else "Friday, 14:02".
- App turn: a 28 px disc of `--bg-inset` with the spiral at 20 px in `--brand-mark` as the avatar, 12 px gap, text `--text-guided-body` (17/1.5) in `--fg`, `max-width: 62ch`, no bubble. Paragraphs 8 px apart. A meta line under a model turn: "Claude · not verified" in `--text-meta`.
- Person turn: right-aligned bubble, `--bg-inset`, padding 10px 14px, radius `16px 16px 4px 16px`, `max-width: 78%`, 17/1.5.
- Grouping: consecutive turns from one side are 4 px apart with the avatar hidden; a new side is 12 px apart; the last bubble of a person group keeps the 4 px tail corner.
- Typing: three 6 px dots in `--fg-tertiary`, 1.2 s bounce with 150 ms stagger, in the app slot before the first word (`?s=chat-thinking`).
- Streaming caret: a 2 px by 1em bar in `--accent`, 1 s step blink, after the last written character (`?s=chat-writing`); the composer's send turns into Stop (a 14 px square, paper button); a state line "Writing. Stop to ask something else." in `--text-meta`.
- Entrance: `msg-in` 180 ms `--ease-out`, opacity 0 to 1 and 6 px rise; the card uses the same at `--motion-base`. None under reduced motion.
- Cards in the chat: `--bg-elevated`, 1 px `--border`, `--radius-md` (12), padding 14px 18px 18px, `max-width: 520px`, the 3 px cue on the left edge in `--sev-cue-critical` or `--sev-cue-high`, headline 16/600 with the severity icon, body `--text-reading` in `--fg-secondary`, one 44 px primary on the accent gradient and one link.
- Scroll-to-bottom pill: centred above the foot, paper, hairline, `--radius-pill`, 6px 12px, the arrow-down icon and "New messages", a 2 px 8 px soft shadow.
- Chips: at most three, `--radius-pill`, 32 px, padding 0 14px, paper, hairline, `--text-guided-meta`; hover `--bg-inset` with `--border-strong`; press `--bg-pressed` and `scale(0.98)`; disabled while the model writes.
- Composer: paper, 1 px `--border-strong`, radius 22, padding 6px 6px 6px 16px, a 32 px textarea that grows to 140, placeholder "Ask me, or tell me what to do." in `--fg-secondary`; focus `border-color: --focus` plus a 4 px `--focus-halo` ring. Send: a 36 px disc on the accent gradient with the arrow-up in `--accent-fg`; disabled it is `--bg-inset` with `--fg-secondary`. Return sends, shift-Return breaks a line, Cmd-L focuses it.

Where the chat is not the stage: the opening message after a check is three short lines (the since line as meta, the count with the urgent item, "Tick what you want done on the left, then tap Fix these for me."). Model answers may land a card; while the result panel is idle, every model card is a row or a small card in the chat, never a second result list.

## 3. The no-AI case (`?s=no-ai`)

The composer still works: placeholder "Ask what is urgent, or what I checked."; the typed forms (what is urgent, what did you check, do it for me, check again, leave it alone, later) answer as today. Anything else answers "I can answer that once your AI is connected." with one "Connect my AI" link. Under the composer one line: "Connect your AI to ask me things from here. Connect my AI". The chips stay. The panel is untouched; a check-up, the batch and the walk never need the model.

## 4. The watch card on a notification tap (`?s=watch`)

The window opens on the home; the panel is whatever it was (here the closing state). The chat appends a day divider with the time, then an app turn "Something to look at. I saw this at 13:58. I have not deleted anything." and the look card: the high cue, "A new program starts when you log in", "Bad software often starts this way.", primary "Show me", link "I know, leave it". Act now keeps the critical cue, "Act now: …" and "See what to do". Chips: Look into this · Watch closer · What's next?. The log scrolls to the card and its headline takes focus.

## 5. The password

macOS asks once per session, not once per fix. The Rust batch engine holds the one authorisation; the walk's cards reuse it while the session lasts. The panel states it once, on the password line and in the working band: "macOS asks for your password once. I never see it." The app never draws a password field.

## 6. Sizes

- 1100 x 700: the split, 55 / 45. The result panel's primary sits at about y 610 with the 720-px-high rules (head padding 18/16, rows 38 px, body padding 10/18). The chat column is 470 px wide; bubbles wrap at 78 percent.
- 1512 x 900: the same split with the panel's inner padding at 32 px and the pane padding at 36/44; the panel is 800 px wide, the chat 650. Nothing is a thin strip.
- 900 x 600: one column; the panel first at 20 px padding, the chat under it with `min-height: 70vh`, the foot sticky at the window's foot. The whole page scrolls; the person reaches the chat by scrolling past the panel, and the composer is always on screen.
- Dark: the band is `#3a2c27` to `#553d33`, grain on screen at 0.75; everything else is the dark token set.

## 7. What changes in apps/desktop/src

| file | change |
|---|---|
| `guided/screens/Home.tsx` | Draws the split: `<div class="home-split"><CheckUpPanel …/><ChatScreen …/></div>` for every phase. `phase.kind` picks the panel state only; the chat mounts once and survives the phases. |
| `guided/screens/CheckUpPanel.tsx` (new) | The panel: the band (`PanelBand`: title, lead, urgent line, ring or count, bar), then one of `ReadyBody`, `DiagnosingBody`, `ResultBody`, `WorkingBody`, `WalkBody`, `ClosingBody`. Takes the controller and the chat bridge's result-card state. |
| `chat/ChatStart.tsx` | Becomes `ReadyBody` inside the panel: the sentence and the one primary; `useGuidedHero` goes (the band is the hero now). |
| `chat/ChatProgress.tsx` | Becomes `DiagnosingBody`: the pacer's rows as the two-column area list, the found count and the bar; the one-line form stays as the `aria-live` status. |
| `chat/ChatScreen.tsx` | Loses the home concerns: no hero, no opening card in the log. Gains the pane head, the day divider, `ChatPerson` grouping (`grouped` when the previous message is the same side), the typing dots before the first chunk, the caret while `stream.kind === "streaming"`. |
| `chat/ChatCard.tsx` | The `result` kind is no longer drawn in the log: `ResultBody` reads the same `RecipeCardState` through the bridge and calls the same handlers (`toggle`, `toggleLater`, `leaveAloneRow`, `unlockToggle`, `primary`, `link`). Other kinds keep the card look with the new paddings and the `max-width`. |
| `chat/ChatApp.tsx` | The opening message is three lines, no `.chat-details` link (Details lives on the panel); `DailyCard` line stays. |
| `chat/ChatComposer.tsx`, `ChatChips.tsx`, `ChatNewPill.tsx` | Pill-shaped chips, the rounded composer, the disc send and its Stop form, the pill with the arrow. Behaviour unchanged. |
| `chat/walk.ts`, `controller.ts` | The walk's promoted card is drawn by `WalkBody` in the panel (the `live` card id), not in the log; `scheduleWalk(filter)` and `walkFilter` as DESIGN-SIMPLE section 3. |
| `styles/chat.css` | `.chat-person` radii and grouping, `.chat-avatar`, `.chat-day`, `.chat-dots`, `.chat-caret`, `.chat-chip` pill, `.chat-composer` 22 px, `.chat-send` disc, `.chat-card` paddings and `max-width`, `msg-in`. |
| `styles/guided.css` | `.home-split` grid and the 1099 px stack, `.panel`, `.panel-band` with the gradient and grain, `.panel-rows`, `.panel-activity`, `.panel-walk`, the 720 px short-window rules; the `.guided` 560 px column no longer applies to the home. |
| `styles/tokens.css` | `--gradient-band` light and dark (two stops each, measured by `scripts/contrast.ts`). |
| `guided/GuidedShell.tsx` | The strip's Stop while scanning, the gear otherwise, unchanged; `useGuidedHero` keeps working for the expert screens. |
| `qa/harness.ts` | The home region: `home-ready`, `home-diagnosing`, `home-result`, `home-result-free`, `home-working`, `home-done-walk`, `home-closing`, `home-chat`, `home-chat-writing`, `home-no-ai`, `home-watch-look` at 900, 1100 and 1512; one `.button-primary` inside `.panel` and at most one inside the live chat card. |

Nothing changes in `packages/core`, `src-tauri` or the security model. The result rows contract, the batch engine, the walk, the accept card and the licence field of DESIGN-SIMPLE section 3 are reused as they are; only where they are drawn moves.

## 8. Build cost

1. **Stage 1, the split and the panel shell** (1 day): `home-split` grid, `CheckUpPanel` with the band, `ReadyBody` and `DiagnosingBody` from `ChatStart` and `ChatProgress`, the strip's Stop. Harness: `home-ready`, `home-diagnosing`.
2. **Stage 2, the result body** (1 to 1.5 days): `ResultBody` over `RecipeCardState`, the ring, the locks and the licence field, the primary's two labels, Details. `ChatCard` stops drawing `result`. Harness: `home-result`, `home-result-free`, the untick and unlock shots.
3. **Stage 3, working, done and the walk in the panel** (1 day): `WorkingBody` over the activity events, `WalkBody` over the live card, the accept card in the same slot, the closing band. Harness: `home-working` (volatile), `home-done-walk`, `home-closing`.
4. **Stage 4, the chat restyle** (1 day): avatar, grouping, day divider, dots, caret, pill chips, rounded composer, send disc and Stop, the pill, the card paddings, `msg-in`; the no-AI line; the watch card. Harness: `home-chat`, `home-chat-writing`, `home-no-ai`, `home-watch-look`; `motion.ts` checks the 180 ms entrance and its absence under reduced motion.
5. **Stage 5, sizes and dark** (0.5 day): the 900 stack, the 1512 paddings, `contrast.ts` for the band stops, the three-size shots light and dark.

About 5 days for one session, the stages landing green one at a time. Stage 2 and 3 depend on P1's result-card state; stage 4 depends on nothing and can run first.

## 9. Risks

- Two scroll areas at 1100: the panel pane and the chat log each scroll alone. On a 700 px window the free result with the licence field open pushes the primary under the fold; keeping the field closed until Unlock keeps it on screen, and the harness pins the primary's bottom at or under 700.
- The walk card in the panel and the model's cards in the chat are two places a primary can appear. The one-primary rule becomes one per pane: the harness asserts one in `.panel` and at most one live in `.chat`.
- `ChatCard` and `ResultBody` draw the same state in two places during the move (the log keeps the result card until stage 2 lands). The feature flag is the phase: stage 2 removes the `result` kind from the log in the same commit.
- Grain on the band: a second grain layer over a gradient with text on it. `--fg` on the band's deepest stop (`#edd5c4`) is 11.1:1 and `--sev-critical-fg` 4.68:1 light (the first draft's `#e8c9b4` measured 4.21:1 and was lightened); dark `--fg` on `#553d33` is 8.65:1 and `--sev-critical-fg` 5.25:1. `contrast.ts` gains the two band rows so a later tweak cannot drop below 4.5:1.
- The 900 stack puts the chat under a tall panel; the person may not notice the chat. The sticky composer at the foot is the cue, and the head "ASK TALOS" is the second.
- The mock's spiral is an Archimedean approximation of the kit mark for file size; the app uses `SpiralMark.tsx`.
- Not checked: WebKit (the Tauri webview) rendering of `mix-blend-mode` on the band's grain pseudo-element over a gradient; the harness's `webkit.ts` run is the place to confirm it.
