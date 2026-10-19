# Home v2, design "stage"

The check-up fills the window as a stage. The chat lives in a drawer that rises from a persistent field at the bottom edge (Raycast, Spotlight). The panel never sits inside the chat. Mock: `apps/desktop/qa/mock/stage/index.html?s=<state>`; shots: `docs/mocks/home-v2-stage/`. Draft, not built.

## 1. Frame at 1100 x 700

```
┌ title strip 52 ─────────────────────────────────────────────────── ⚙ ┐
│ ◎ Talos Labs                                                          │
├────────────────────────────────────────────────────────────────────────┤
│  canvas: sand to clay gradient, grain, spiral band top right at 10 %   │
│  ┌ stage panel: paper, hairline, radius 16, 24 px in from the edges ┐  │
│  │  header (fixed)                                                   │  │
│  │  body (scrolls alone)                                             │  │
│  │  footer (fixed): the one primary, the Details link                │  │
│  └───────────────────────────────────────────────────────────────────┘  │
│  [What is urgent?] [What did you check?] [Your week]      chips, 32 px  │
│  ┌ Ask me, or tell me what to do.                              ( ↑ ) ┐  │
│  └ field: paper, hairline strong, radius 12, 44 px, send 36 px ──────┘  │
└────────────────────────────────────────────────────────────────────────┘
```

- Grid rows: strip 52, stage 1fr, foot 106 (chips 32 + 8 + field 44 + padding). The panel takes its content height up to the stage height (READY sits centred, the rest at the top); its body scrolls, the header and footer do not, so the primary is on screen at every size.
- Panel width: full stage width minus 48 px up to 920 px, centred. At 1512 the panel is 920 wide and the field matches it. Nothing is a thin column.
- The field is the same element in every state. A tap or typing opens the drawer. The drawer is the transcript (60 % of the window, `top: 40%`), sliding up from the field in 200 ms; the stage behind dims with `--scrim` in the same 200 ms. Escape, a tap on the dim or the chevron on the drawer's handle closes it. When closed, the chips sit on the field; when open, the same chips sit above the composer inside the drawer.
- The field placeholder is the existing `CHAT.placeholder`, "Ask me, or tell me what to do." ("Ask me anything" scores 1.67 syllables a word and fails the copy test).

## 2. Screens, exact copy

READY (`?s=ready`). Chips: "What do you look at?" · "What I never read".

```
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │ ░░ hero band 200 px: sand to terracotta gradient, grain, the ◎ ░░ │  │
│  │ ░░ check-up rings 64 px in paper at the centre ░░░░░░░░░░░░░░░░░░ │  │
│  │                                                                   │  │
│  │        I'll look at your Mac's safety settings and fix what I     │  │
│  │        can. Nothing leaves your Mac.                              │  │
│  │                                                                   │  │
│  │                    [     Check my Mac     ]   44 px, 280 wide     │  │
│  └───────────────────────────────────────────────────────────────────┘  │
```

Stopped and failed draw the same panel with `STOPPED.title` or `FAILED.title` + `FAILED.body` and their buttons.

DIAGNOSING (`?s=diagnosing`). The field stays open for questions; chips unchanged.

```
│  │ Checking your Mac. 9 of 17 areas.                   5 found so far │  │
│  │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░ progress 6 px, gradient fill     │  │
│  │ ✓ Disk encryption            1 found │ ✓ Screen lock       nothing │  │
│  │ ✓ Firewall                   1 found │ ✓ User accounts     nothing │  │
│  │ ✓ App and system protection  nothing │ ◌ Checking password settings│  │
│  │ ✓ Malware protection         nothing │   Open network ports        │  │
│  │ ✓ Software updates           1 found │   Remote access             │  │
│  │ ... two columns at 1100 and up, one at 900 ...                     │  │
```

Rows reveal in catalogue order on the pacer (at least 6 s, 4.5 s reduced). The counter steps up as rows settle; "5 found so far" is the thing that reads as urgency while the person waits. The rows that fall into the "nearly done" phase read `CHAT.progressPreparing` on the headline. A permission prompt swaps the headline for `CHAT.progressPrompting`.

RESULT (`?s=result`, licensed). Meta line above the headline: "Since last time: 2 fixed, 1 new." Chips: "What is urgent?" · "What did you check?" · "Your week".

```
│  │ 8 things to fix. Your Mac: Poor.                                   │  │
│  │ ⛔ One of these is urgent.                                          │  │
│  ├────────────────────────────────────────────────────────────────────┤  │
│  │ ☑ ⛔ Your disk is not locked                   I'll show you where  │  │
│  │ ☑ ⚠ The firewall is off                                            │  │
│  │ ☑ An update is waiting                        I'll show you where  │  │
│  │ ☑ A shared folder has no password                  needs a choice  │  │
│  │ ☑ Your Mac has no backup                      I'll show you where  │  │
│  │ ☑ Anyone nearby can send you files                                 │  │
│  │ ☐ Your Mac answers strangers on the network        Leave it alone  │  │
│  │ ☑ App Store apps do not update on their own                        │  │
│  ├────────────────────────────────────────────────────────────────────┤  │
│  │ 🔑 macOS asks for your password once. I never see it.              │  │
│  │ [        Fix these for me        ]                        Details  │  │
```

Rows are 42 px, hairlines between, 22 px checkboxes drawn in the accent when ticked, the severity icon (octagon, triangle) in `--sev-critical-fg` / `--sev-high-fg` and a 3 px cue bar on the left edge of critical and high rows. The trailing note is `--text-guided-meta` in `--fg-secondary`. An unticked row trades its note for the "Leave it alone" link. With only pane rows ticked the primary reads "Show me where". Nothing to fix: "Nothing to fix. Your Mac: Good.", no rows, no primary, the grade disc in the hero band.

RESULT, free (`?s=result-free`). The three free rows ticked, five locked rows (36 px, the ticked rows 40 px on this state) as plain rows with the lock glyph and no checkbox, then one unlock row: the count, and in place of the "Unlock" link once tapped, the licence field (`LicenceField`, its own "Buy a licence" link; no second Buy button). Eight rows and the unlock row fit above the footer at 1100 x 700. Chips drop "Check again".

```
│  │ 🔒 A shared folder has no password                                 │  │
│  │ 🔒 Your Mac has no backup                                          │  │
│  │ 🔒 Anyone nearby can send you files                                │  │
│  │ 🔒 Your Mac answers strangers on the network                       │  │
│  │ 🔒 App Store apps do not update on their own                       │  │
│  │ 5 more in the full version. [ Paste your licence key ] [Activate] Buy a licence │
```

WORKING (`?s=working`). The primary and the link are gone; the ticked rows are a plain list with a state word; the activity rows sit under them; the password line is the first thing under the headline. One macOS dialog.

```
│  │ Fixing 4 things.                                                   │  │
│  │ 🔑 macOS asks for your password once. I never see it.              │  │
│  ├────────────────────────────────────────────────────────────────────┤  │
│  │ ✓ Getting ready                                                    │  │
│  │ ◌ Fixing 4 things                                   your password  │  │
│  │   Checking it worked                                               │  │
│  ├────────────────────────────────────────────────────────────────────┤  │
│  │ ✓ The firewall is off                                        done  │  │
│  │ ◌ Anyone nearby can send you files                         2 of 4  │  │
│  │   Your Mac answers strangers on the network                        │  │
│  │   App Store apps do not update on their own                        │  │
│  │ Then, one at a time: 4 things that need you.           --fg-secondary│
```

Each batch row settles to "done" or "did not change" (`ACTIVITY.words`). A row that did not change and has a pane becomes a show item in the walk.

WALK (`?s=walk`, extra state). "Done. 4 things fixed." stays as the headline; the settled rows collapse to a one-line summary; the next noted item lands inside the panel as a card with its own primary. Only one card is on screen at a time; "1 of 4" is the meta.

```
│  │ Done. 4 things fixed.                                 1 of 4 left  │  │
│  │ ✓ 4 done · 0 did not change                                        │  │
│  ├ card: paper, hairline, radius 12, cue bar for critical/high ───────┤  │
│  │ A shared folder has no password                                    │  │
│  │ Anyone on your network can open it without a password.             │  │
│  │ ( ) Add a password      (•) Stop sharing it                        │  │
│  │ [       Stop sharing it       ]                      Do this later  │  │
```

A pane item draws `SHOW.lead` and "Show me where"; a passphrase item draws the `PassphraseForm` and "Add a password". Every primary is the person's own tap and macOS's own dialog.

ACCEPT (`?s=accept`, extra state). "Leave it alone" on a row lands the accept card in the same slot: headline "Leave it alone?", body `CHAT.acceptBody` "I can stop asking. Your Mac stays at risk until it's done.", primary "Leave it alone", link "No, keep asking". Its primary accepts and removes the row; its link leaves the row unticked.

DONE (`?s=done`). The closing line is the headline; the rows are the record; the primary is "Check again" (licensed; unlicensed the panel has no primary and the field's chips carry on).

```
│  │ 6 fixed, 2 still open.                                             │  │
│  │ I'll keep checking from the menu bar.                              │  │
│  ├────────────────────────────────────────────────────────────────────┤  │
│  │ ✓ The firewall is off                                        done  │  │
│  │ ✓ Anyone nearby can send you files                           done  │  │
│  │ ⏱ Your disk is not locked                             not changed yet │
│  │ ⊘ Your Mac answers strangers on the network               left alone │
│  │ [          Check again          ]                         Details  │  │
```

Chips: "Check again" · "What did you check?" · "Write this up".

CHAT (`?s=chat`). The drawer is open over the result stage, which is dimmed and still readable. Inside, a person bubble on the right, app turns on the left under the spiral avatar, consecutive app turns grouped under one avatar, a card with a real surface and one primary, the day divider, the scroll-to-bottom pill, the three chips, the composer with a focus ring.

```
│  ░░░ dimmed stage: "8 things to fix. Your Mac: Poor." still legible ░░░ │
│  ┌ drawer: paper, top hairline, radius 16 16 0 0, shadow-sheet ─ ⌄ ───┐  │
│  │                          ── Today ──                               │  │
│  │                                        ┌──────────────────────────┐│  │
│  │                                        │ What is urgent?          ││  │
│  │ ◎  This one is urgent:                 └──────────────────────────┘│  │
│  │    ┌ card ──────────────────────────────────────────────┐          │  │
│  │    │ ⛔ Your disk is not locked                           │          │  │
│  │    │ If your Mac is lost or stolen, anyone can read your  │          │  │
│  │    │ files.                                               │          │  │
│  │    │ [    Show me where    ]                 Do this later│          │  │
│  │    └──────────────────────────────────────────────────────┘          │  │
│  │                          ( ↓ New )                                 │  │
│  │ [What is urgent?] [What did you check?] [Your week]                │  │
│  │ ┌ Ask me, or tell me what to do.                          ( ↑ ) ┐  │  │
```

CHAT, writing (`?s=chat-writing`). The person's "Why does it matter?" bubble, then the app turn as the three-dot indicator until the first token arrives; the send button becomes Stop. CHAT, streaming (`?s=chat-streaming`, extra state): the same turn with the words and the caret at the end, and the meta line "Not verified · Claude" under it, as every model line carries.

NO AI (`?s=no-ai`). The field's placeholder reads `CHAT.placeholderNoAi` "Ask what is urgent, or what I checked." A typed "what is urgent" is answered by the grammar (the same card as above). A free sentence gets `CHAT.noAi` "I can answer that once your AI is connected." and one line `CHAT.connectLine` "Connect your AI to ask me things from here." with the link `CHAT.connectLink` "Connect my AI". Chips are the same three. The check-up never waits on this.

WATCH (`?s=watch`, extra state). A tapped notification opens the window with the drawer up and one card in the chat: "A new program starts when you log in" / "Bad software often starts this way." / primary "Show me" / link "I know, leave it". Act now: "Act now: A new program started running on its own", primary "See what to do". The stage behind is whatever it was.

## 3. Panel states and transitions

| From | To | Trigger | Motion (0 ms under reduced motion) |
|---|---|---|---|
| ready | diagnosing | "Check my Mac" | 200 ms crossfade; the hero band shrinks to the 6 px progress bar |
| diagnosing | result | the pacer ends | rows fade in 250 ms staggered 30 ms; the count in the headline fills over 600 ms |
| result | working | "Fix these for me" | primary and link fade 150 ms; unticked rows drop; activity rows enter 200 ms |
| working | walk | the batch settles, noted rows remain | settled rows collapse 250 ms; the first card enters 200 ms |
| walk | walk | a card resolves | the card fades 200 ms; the next enters; the meta counts down |
| walk or working | done | nothing left | 200 ms crossfade to the closing line |
| any | chat open | field focus, chip, typed text, a notification tap | drawer 200 ms `translateY(100%)` to 0, scrim 0 to 1 |
| chat open | closed | Escape, scrim tap, the handle | the reverse, 200 ms |

The stage and the drawer are siblings; opening the drawer never unmounts or re-renders the panel. A card landing in the chat while the drawer is closed opens it. A typed "fix everything" ticks every row on the stage and closes the drawer so the person sees the primary.

## 4. Chat visual spec (values from `tokens.css`)

- Drawer: `position: absolute; top: 40%; bottom: 0; background: var(--bg-elevated); border-top: 1px solid var(--border); border-radius: var(--radius-lg) var(--radius-lg) 0 0; box-shadow: var(--shadow-sheet)`. Handle: 36 x 4 px pill in `--border` centred, 8 px from the top; the chevron button is `aria-label="Close"`. Scrim: `var(--scrim)` over the stage.
- Person turn: right-aligned, `max-width: 72%`, `padding: 10px 14px`, `border-radius: var(--radius-md)`, `background: var(--bg-inset)`, `font: var(--text-guided-body)`. The first bubble of a group keeps a 4 px corner at the top right (`border-top-right-radius: 4px`).
- App turn: left, no bubble; the spiral mark 28 px in `--brand-mark` as the avatar; the text in `--text-guided-body` with `max-width: 72%`. Consecutive app turns share one avatar; inside a group the gap is 6 px, between groups 20 px.
- Entrance: `@keyframes chat-in { from { opacity: 0; transform: translateY(6px) } }`, `var(--motion-base)` 200 ms (the brief's 150 to 200), `var(--ease-out)`. Restored transcripts draw with no animation (`[data-restored="true"]`, as today).
- Typing: three 6 px dots in `--fg-tertiary`, 4 px apart, bouncing 3 px on a 1.2 s loop staggered 150 ms, shown until the first token. Caret: a 2 px x 1em bar in `--accent` after the last word, blinking 1 s steps. Reduced motion: static dots, no caret, text updates whole.
- Cards in the chat: `background: var(--bg-elevated)`, `border: 1px solid var(--border)`, `border-radius: var(--radius-md)`, `padding: 16px 20px 20px`, the 3 px cue bar for critical and high, headline `--text-guided-list` 600, body `--text-guided-body` in `--fg-secondary`, one `.button-primary` 44 px on `--gradient-accent`, one `.guided-link`.
- Composer: `min-height: 44px; padding: 11px 14px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--bg-elevated)`; the send button 36 px round in `--gradient-accent` with the 20 px arrow; focus `box-shadow: 0 0 0 3px var(--focus-halo); border-color: var(--focus)`. Streaming swaps the arrow for the 14 px stop square.
- Chips: 32 px pills, `border-radius: var(--radius-pill)`, hairline, paper; hover `--bg-hover`; press `--bg-pressed` and `scale(var(--press-scale))`; both 150 ms.
- Scroll pill: "New" with the down arrow, centred 8 px above the chips, paper, hairline, pill radius, `--text-guided-meta`.
- Divider: a hairline either side of "Today" in `--text-guided-meta` `--fg-secondary`.

## 5. Section 3 of DESIGN-SIMPLE inside the panel

`resultSeed` is unchanged; `ChatCard`'s `result` branch becomes the panel's body. Rows, notes, locks, the unlock line and `LicenceField`, the password meta, the primary and the link keep their DOM (`ul.recipe-list[data-result]`, `li.guided-row`, `span.chat-row-note`, `button.chat-row-link`, `li.chat-row-locked`, `p.chat-unlock`, `div.guided-licence`, `p.chat-card-meta`, one `button.button-primary`, one `button.guided-link`), so the harness assertions and `ChatCard.test.tsx` carry over with a new root selector. The batch engine runs over the ticked and allowed rows as today; the activity rows are `ChatActivity` moved into the panel. The walk's cards (`startWalk`, `walkNext`, `walkFilter`) render in the panel's card slot instead of the transcript; the accept card lands in the same slot. The closing line (`end_reached`) is the panel's done header. Model cards keep landing in the chat.

## 6. No AI, the watch, the password

- No AI: the composer answers the typed forms (`grammar.ts`) and offers the one connect line; the panel is untouched. The chips never need the model.
- Watch: `watch` open sets the drawer open and appends the look or act card (`watch_noticed`), section 6 of DESIGN-SIMPLE. The stage is not re-drawn.
- Password: macOS asks once per session; the one line "macOS asks for your password once. I never see it." is drawn in the panel above the primary and again on the working header. The Rust side (the other session) holds the rule; the design draws the sentence once per state.

## 7. Widths

900 x 600: panel full width minus 48; the result body scrolls behind the fixed footer; the diagnosing list is one column; the drawer top is at 240 px. 1100 x 700: as drawn. 1512 x 900: panel and field 920 px centred; the diagnosing list two columns; the drawer the same 920 px. Light and dark share the tokens; the hero band in dark goes espresso to `--gradient-accent-end`.

## 8. Changes in `apps/desktop/src` (file level)

- `guided/screens/Home.tsx`: renders `<Stage>` and `<AskDrawer>` as siblings for every phase; the phase picks the stage body. No phase renders the chat as the root.
- `chat/ChatStart.tsx`: becomes `stage/StageReady.tsx` (the hero band, the sentence, the button; stopped and failed variants).
- `chat/ChatProgress.tsx`: becomes `stage/StageDiagnosing.tsx` (the headline, the bar, the count, the area grid over `useScanPacer`).
- `chat/ChatCard.tsx`: the `result` branch moves to `stage/StageResult.tsx`; the walk and accept cards render through a `slot` prop; the other kinds are unchanged.
- `chat/ChatScreen.tsx`: becomes the drawer body (`AskDrawer`), keeps `useChat`, the focus and scroll logic, `ChatFoot`; gains `open`, `onClose`.
- `chat/ChatApp.tsx`: drops the opening's `Details` button (it is the panel footer's) and the opening's result card.
- `chat/ChatComposer.tsx`, `ChatChips.tsx`, `ChatNewPill.tsx`, `ChatPerson.tsx`, `ChatModel.tsx`: restyle only; `ChatModel` gains the dots and the caret.
- `styles/chat.css`: the drawer, bubbles, avatar, grouping, dots, caret, composer, pills, pill. `styles/guided.css`: the stage grid, the panel, the hero band, the row sizes, the drawer scrim. `styles/stage.css` is cleaner: one new file, imported by `main.tsx`.
- `app/App.tsx`: the `watch` case opens the drawer (`draft.ts` gains `drawer: { open }`).

## 9. Build cost

1. Stage frame, READY and DIAGNOSING, the field and the chips closed: 1 day.
2. RESULT and RESULT-FREE in the panel, the footer, the unlock field, tests re-rooted: 1.5 days.
3. WORKING, the walk slot, the accept card, DONE: 1.5 days.
4. The drawer, the restyle, dots and caret, the watch open: 1.5 days.
5. Harness shots at the three sizes, axe, contrast on the hero band: 0.5 day.

About 6 days for one person, after P0 lands.

## 10. Risks

- The result body scrolls at 900 x 600 (eight rows do not fit above the fixed footer); the person must notice the scroll. The hairline under the header and the cut row at the fold are the cues; a shadow is against the kit.
- The drawer hides the panel's footer while open; a card primary in the chat and the panel's primary are never both visible, which keeps the one-primary rule but may confuse "what to click" when the drawer is left open. The scrim and the handle are the cues.
- The hero band's text contrast: the sentence sits on paper, not on the band, on purpose; keep it so.
- Two columns in DIAGNOSING at 1100 need the labels under 30 characters; "Checking files for saved passwords" wraps.
- `ChatCard.test.tsx` and the `chat-result-*` harness shots re-root; about 40 assertions move.
