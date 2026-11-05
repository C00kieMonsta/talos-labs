# The home, version 2: stacked

Designer 1 of 3, key `stacked`. Mock: `apps/desktop/qa/mock/stacked/index.html` (`?s=ready|diagnosing|result|result-free|working|done|chat|chat-writing|chat-thinking|no-ai|watch`), shots in `docs/mocks/home-v2-stacked/` from `cd apps/desktop && pnpm exec tsx qa/mock/stacked/shot.ts`.

The angle: one column. The check-up panel is a card at the top of the column; the chat is the canvas under it; the composer is pinned at the bottom. Like the Claude desktop app with a pinned artefact above the conversation. The panel never lives inside a chat message, and the chat never depends on the panel.

## 1. Layout

- Strip: 52 px, the brand (spiral mark 24 + "Talos Labs" 13/600) at the left, the gear at the right (hidden before the first check; Cancel ✕ while diagnosing).
- Column: `width: clamp(560px, 62vw, 760px)`, centred. 560 at 900, 682 at 1100, 760 at 1512. Never a thin strip: the column grows with the window and the panel's notes move to the right of the row at 1400 px and wider.
- The log (`.log`): the scrolling region, the panel first, then the day divider and the turns. 24 px top padding (32 at 760 px tall and more).
- The foot (`.foot`): flat sand, pinned at the bottom: the chips row, then the composer. The "New messages" pill floats 8 px above it.
- The canvas: the warmth pass unchanged (`.content::before` gradient, `::after` grain). The spiral hero band top-right on `ready` and `diagnosing` only; once there is a result the panel's own band carries the spiral.
- The panel foot (the password line, the primary, Details) is `position: sticky; bottom: 0` inside the panel, paper with a top hairline: the primary is on screen at every height while the panel is in view, including 900x600 where only three rows fit above it.
- Once the panel's head scrolls out (a long chat), it collapses to a pinned bar above the log: the check-up icon, "8 things to fix · Poor", "7 ticked · ⛔ 1 urgent", the small primary, a chevron that scrolls the panel back into view. `?s=chat` draws this bar.

## 2. The screens at 1100 (the exact copy)

READY (first launch; no composer, no gear). The band holds the whole panel.

```
┌ Talos Labs ──────────────────────────────────────────────────┐
│ ┌──────────────────────────────────────────────────── ◎◎◎ ┐ │
│ │ Your check-up                                            │ │
│ │ Let's check your Mac.                                    │ │
│ │ I'll look at your Mac's safety settings and fix what I   │ │
│ │ can. Nothing leaves your Mac.                            │ │
│ │ [ Check my Mac ]                                         │ │
│ └──────────────────────────────────────────────────────────┘ │
```

DIAGNOSING (Cancel ✕ in the strip; the areas land one by one as the pacer reveals them; the count rises; the fill moves).

```
│ ┌──────────────────────────────────────────────────── ◎◎◎ ┐ │
│ │ Your check-up                                            │ │
│ │ Checking your Mac.                                    ◌  │ │
│ │ 6 of 17 areas read · 3 things found so far               │ │
│ │ ▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░░░░                      │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ✓ Disk encryption                              1 found   │ │
│ │ ✓ Firewall                                     1 found   │ │
│ │ ✓ App and system protection             nothing to fix   │ │
│ │ ✓ Malware protection                    nothing to fix   │ │
│ │ ✓ Software updates                             1 found   │ │
│ │ ◌ Screen lock                                  reading   │ │
│ │ ○ User accounts                                          │ │
│ │ 10 more areas to read. Nothing leaves your Mac.          │ │
│ └──────────────────────────────────────────────────────────┘ │
```

"Nearly done." replaces the title for the pacer's `preparing` phase; `CHAT.progressPrompting` replaces the Screen lock row's state word while the Automation prompt is up.

RESULT, licensed (the dev-machine fixture of DESIGN-SIMPLE section 3; the chat opens under it).

```
│ ┌──────────────────────────────────────────────────── ◎◎◎ ┐ │
│ │ Your check-up · Since last time: 2 fixed, 1 new.         │ │
│ │ 8 things to fix. Your Mac: Poor.                 ( Poor )│ │
│ │ ⛔ One of these is urgent.                                │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ☑ ⛔ Your disk is not locked                              │ │
│ │       I'll show you where                                │ │
│ │ ☑ ⚠ The firewall is off                                  │ │
│ │ ☑ ⚠ An update is waiting                                 │ │
│ │       I'll show you where                                │ │
│ │ ☑   A shared folder has no password                      │ │
│ │       needs a choice                                     │ │
│ │ ☐   Your Mac has no backup                Leave it alone │ │
│ │ ☑   Anyone nearby can send you files                     │ │
│ │ ☑   Your Mac answers strangers on the network            │ │
│ │ ☑   App Store apps do not update on their own            │ │
│ ├ sticky ──────────────────────────────────────────────────┤ │
│ │ 🔑 macOS asks for your password once. I never see it.    │ │
│ │ [ Fix these for me ]   Details                           │ │
│ └──────────────────────────────────────────────────────────┘ │
│ ──────────────────────── Today ───────────────────────────── │
│ ◎ Your check-up is above. Tick what I should fix, or ask me  │
│   about any of it.                                           │
│ (What is urgent?) (What did you check?) (Your week)          │
│ ╭ Ask me, or tell me what to do.                        (↑) ╮ │
```

At 1400 px and wider the note sits at the row's right ("I'll show you where" on the same line) instead of under the text. The eyebrow carries the since line or the daily line (DESIGN-SIMPLE section 4, "The opening"); with no diff it reads "Your check-up · Today 09:12".

RESULT, free: the free three ticked, then five locked rows (🔒, no checkbox, no note, `--fg-secondary` text), then:

```
│ │ 🔒  A shared folder has no password                       │ │
│ │ 🔒  Your Mac has no backup                                │ │
│ │ 🔒  Anyone nearby can send you files                      │ │
│ │ 🔒  Your Mac answers strangers on the network             │ │
│ │ 🔒  App Store apps do not update on their own             │ │
│ │ 5 more in the full version.  Unlock ›                     │ │
│ │ [ Paste your licence key          ] [Use it] Buy a licence│ │
│ ├ sticky ──────────────────────────────────────────────────┤ │
```

"Unlock" toggles the existing `LicenceField` in place; a valid key re-draws the panel with the locks gone and those rows ticked.

WORKING (after the tap: the primary, the link and the checkboxes go; one macOS dialog; the ticked batch rows as a plain list with state words; the activity rows; the noted rows wait under a label).

```
│ │ Fixing 4 things.                                      ◌  │ │
│ │ macOS asked for your password once. I never see it.      │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░                      │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ✓ The firewall is off                             done   │ │
│ │ ✓ Anyone nearby can send you files                done   │ │
│ │ ◌ Your Mac answers strangers on the network    working   │ │
│ │ ○ App Store apps do not update on their own     4 of 4   │ │
│ │   ✓ Getting ready                                 done   │ │
│ │   ◌ Fixing 4 things           3 of 4 · your password     │ │
│ │   ◎ Checking it worked                                   │ │
│ │ Then, one at a time                                      │ │
│ │   A shared folder has no password        needs a choice  │ │
│ │   Your disk is not locked            I'll show you where │ │
│ │   An update is waiting               I'll show you where │ │
│ ◎ On it. I'll say when each one is done.                     │
```

DONE (the batch settled; after the 1400 ms hold the settled rows fold to one line; the walk lands inside the panel, one card at a time, each with its own primary).

```
│ │ Done. 4 things fixed.                            ( Fair )│ │
│ │ 3 need a tap from you. I'll take them one at a time.     │ │
│ ├──────────────────────────────────────────────────────────┤ │
│ │ ✓ 4 fixed, 1 did not change                        Show  │ │
│ │ 1 of 3 · needs a choice                                  │ │
│ │ ┃ A shared folder has no password                        │ │
│ │ ┃ Anyone on your network can open it without a password. │ │
│ │ ┃ Which folder shall I lock?                             │ │
│ │ ┃ ◉ Public   ○ Shared Drop Box                           │ │
│ │ ┃ [ Add a password ]  Do it later                        │ │
│ │ Next: your disk is not locked, then an update is waiting.│ │
│ ◎ 4 fixed. The rest need a tap from you, up there.           │
```

When the last card settles the band reads `RESULT.closing` ("6 fixed, 2 still open.") with `WATCH_ON.nextTime`, the body is the folded line, and the chips are the "end" row.

CHAT (`?s=chat`, scrolled; the panel folded to the pinned bar), CHAT-WRITING (the streaming caret, Stop in the composer, no chips), CHAT-THINKING (the three dots before the first word), NO-AI and WATCH are drawn in section 4 and 6.

## 3. The panel: states and transitions

| from | to | what moves |
|---|---|---|
| ready | diagnosing | the band's title crossfades 200 ms; the strip's gear becomes Cancel; the rows land one per pacer reveal with the 180 ms entrance; the fill animates `width` 250 ms per step; the count is `tabular-nums` so it never jitters |
| diagnosing | result | the band crossfades to the headline; the ring fills 900 ms (`--motion-fill`); the rows re-draw as the ticked list; the sticky foot appears; the chat's divider and opening turn land under the panel; the foot (chips, composer) slides in 200 ms |
| result | working | the checkboxes and the foot go; the band reads "Fixing N things."; the activity rows land; macOS asks once; each row settles with the 240 ms tick (static tick under reduced motion) |
| working | done | the settled rows hold 1400 ms (1800 reduced), fold to one line; the first walk card lands with the entrance motion and the focus moves to its headline |
| done | done | each walk card replaces the last in place (crossfade 200 ms); "Do it later" writes the snooze, the next card lands |
| any | folded bar | an `IntersectionObserver` on the band: when it leaves the top, the bar is drawn above the log; the chevron scrolls the panel into view |

Reduced motion: every duration is the token, so 0 ms; the spinner, the dots and the caret are static; the fill and ring jump to their value.

## 4. The chat visual spec (values from tokens.css)

- Turn grid: `grid-template-columns: 28px minmax(0, 1fr)`, column gap 12, 20 px between exchanges, 12 px inside one, `.turn.app.cont` pulled up 10 px with the avatar hidden so consecutive app turns group under one mark.
- App turn: no bubble, `--text-guided-body` in `--fg`; the avatar a 28 px circle, `--bg-elevated`, 1 px `--border`, the spiral mark at 20 px in `--brand-mark`.
- Person turn: right-aligned bubble, `--bg-inset`, radius `16px 16px 6px 16px` (a second consecutive bubble `16px 6px 6px 16px`), padding 10 px 14 px, max-width 78 %, `--text-guided-body`.
- Model text: the app turn's own paragraph, then "Claude · Not verified" at `--text-meta` in `--fg-secondary` once the stream ends (the badge of `ChatModel`). The 2 px left rule of today's `.guided-model` goes.
- Typing dots: three 7 px dots in `--fg-tertiary`, 5 px apart, `dot 1.2s` with 160 ms stagger, translateY −4 px and opacity 0.55 to 1; drawn while `stream.kind === "waiting"` and no text has arrived.
- Caret: 2 px by 1 em in `--accent`, `blink 1.2s step-end` (on 0–49 %, off 50–100 %), on the last text node while streaming.
- Entrance: `turn-in 180ms var(--ease-out)`: opacity 0→1, translateY 6 px→0; the card's `chat-in` 200 ms stays. None under reduced motion (the token is 0 ms).
- Card in the chat: paper `--bg-elevated`, 1 px `--border`, radius 12, padding 16 20 18, max-width 520, the 3 px cue bar inset 10 px top and bottom (`--sev-cue-critical` or `--sev-cue-high`), `h3` at `--text-guided-list` 600 with the severity icon, the one 44 px primary 220 to 320 wide, one `.link` under it.
- Divider: "Today" at `--text-guided-meta` in `--fg-secondary` between two 1 px `--border` lines, 12 px gaps.
- Chips: `border-radius: 999px`, 32 px, padding 0 14, paper, 1 px `--border`, `--text-guided-meta`; hover `--bg-inset` and `--border-strong`; press `--bg-pressed` and `scale(0.98)`; focus ring 2 px `--focus` at 2 px offset. Three at most, above the composer; hidden while a turn runs.
- Composer: one rounded box (radius `--radius-lg` 16, paper, 1 px `--border-strong`, padding 8 8 8 16), a borderless textarea at `--text-guided-body` that grows to 160 px, and a 36 px round send button in `--gradient-accent` with the arrow-up icon at the right; disabled send is `--bg-inset`; Stop is a paper disc with a 12 px square. Focus: `:focus-within` sets the border to `--focus` and `box-shadow: 0 0 0 4px var(--focus-halo)`.
- Scroll pill: "New messages" with the chevron, paper, 999 radius, 1 px `--border`, `--text-guided-meta`, 8 px above the foot, the 180 ms entrance.
- The log under the pinned bar wears a 16 px top mask so turns fade under the bar instead of cutting.

## 5. DESIGN-SIMPLE section 3 inside the panel

The behaviour is section 3's; only the surface moves from a chat card to the panel. `resultSeed` is the panel's seed; the one list stays in severity order with ticked rows first, then locked rows. A row: 20 px checkbox (accent gradient when checked), a 20 px severity icon slot (octagon critical, triangle high, empty otherwise), the headline at `--text-guided-list`, the note (`RESULT.noteShow`, `notePassword`, `noteChoice`) at `--text-guided-meta` under the text (right of it at 1400 and wider), "Leave it alone" in `--accent` in the note's place while unticked. The locked row keeps the kit lock icon in `--fg-tertiary` and no input. The unlock line and `LicenceField` sit after the locked rows. The sticky foot holds `RESULT.password` with the key icon, the primary (`BATCH.button` or `SHOW.button`) and `END.details`.

The batch (the controller's `primary` for `result`) draws as the WORKING screen. The walk (`scheduleWalk(filter)`, `walkNext`) draws its cards inside the panel body, under the folded line, one at a time, each the existing follow-up card with its own primary and the macOS dialog where needed. "Leave it alone" on a row lands the accept card in the same slot: "I can stop asking. Your Mac stays at risk until it's done." with the primary "Leave it alone" and the link "No, keep asking"; its primary removes the row (`row_left_alone`). The unlock field is `recipe_unlocked` as specified. The typed "do it for me" ticks every row and scrolls the panel into view.

## 6. The no-AI case and the watch card

No AI (`?s=no-ai`): the panel and its primary are unchanged; the composer placeholder reads `CHAT.placeholderNoAi` ("Ask what is urgent, or what I checked."); the connect invitation is a grouped app turn, "Connect your AI to ask me things from here." with the one link "Connect my AI ›", once per 14 days; a typed sentence with no grammar match answers "I can answer that once your AI is connected." with the same link; "what is urgent" still lands the urgent card. The chips stay (none of them needs the model).

Watch (`?s=watch`, a notification tap): the window opens on the home with the folded bar and one app turn, "Something to look at. I noticed it at 14:05." and the look card (`FISHY.noticed.headline[kind]`, `WATCH.why[kind]`, primary `WATCH.showMe`, link `FISHY.noticed.link` "I know, leave it"); the chips are the watch row (Look into this · Watch closer · What's next?). An act item draws `CHAT.actHeadline` and `WATCH.seeWhatToDo` with the critical cue.

## 7. What changes in apps/desktop/src (file level)

- `guided/screens/Home.tsx`: every phase renders one `HomeColumn` (new, `chat/HomeColumn.tsx`): `CheckUpPanel` then `ChatScreen`'s transcript and foot. `first_run`, `stopped`, `failed` and `scanning` render the panel alone (no transcript, no foot). `ChatStart.tsx` becomes the panel's READY band (the three variants); `ChatProgress.tsx` becomes the DIAGNOSING panel (the pacer rows, the count, the fill). Their tests keep the one-primary and one-status assertions.
- New `chat/CheckUpPanel.tsx`: the band (eyebrow, title, urgent line, ring), the body (`ResultRows` moved out of `ChatCard.tsx`'s `result` kind, the activity rows from `ChatActivity.tsx`, the walk slot), the sticky foot, the folded bar (`CheckUpBar`). It reads the live result card's state from the store; `ChatCard.tsx` loses the `result` kind and keeps every other kind for the chat.
- `chat/ChatScreen.tsx`: takes `panel` as a slot above the transcript inside `.log`; `useStickToBottom` unchanged; the `IntersectionObserver` for the folded bar lives here.
- `chat/ChatApp.tsx`: the opening message loses its card (`reduce.ts` `opened` lands `resultSeed` on the panel, not as a message) and keeps the one app turn; `ChatModel.tsx` drops the left rule and draws the dots while waiting; `ChatPerson.tsx` gains the grouped-bubble radius.
- `chat/ChatComposer.tsx`: the rounded box, the round send, Stop; `ChatChips.tsx` the pill class; `ChatFoot.tsx` unchanged in shape.
- `styles/chat.css`: `.turn`, `.avatar`, `.bubble`, `.dots`, `.caret`, `.chip` (pill), `.composer`, `.pill`; `styles/guided.css` gains `.panel`, `.band`, `.ring`, `.bar`, `.row` grid, `.actions` sticky, `.pinned`, the 1400 px note rule; `.guided` width becomes the column clamp.
- `qa/harness.ts`: the chat region's selectors (`.chat-card[data-kind="result"]` becomes `.panel[data-state]`); the shots in section 3 of DESIGN-SIMPLE keep their names.

Cost, in stages: (1) panel on top of the existing chat, READY and DIAGNOSING moved into it, column width: 1 day. (2) RESULT rows, sticky foot, free rows and unlock in the panel, `ChatCard` loses the kind: 1.5 days. (3) WORKING and DONE, the walk slot, the fold and the pinned bar: 1.5 days. (4) The chat restyle (turns, bubbles, dots, caret, composer, pills, pill): 1 day. (5) Re-pin the harness shots light and dark at the three sizes, axe: 0.5 day. About 5.5 days for one session, none of it in src-tauri.

## 8. Risks

- Height at 900x600: three rows fit above the sticky foot; the rest scroll inside the panel's own extent. If the maintainer wants all eight rows visible at once at 600 tall, the rows must drop to 36 px, which crowds the 16 px text.
- Two pinned regions (the panel foot and the chat foot) at 700 tall leave about 330 px of scrolling content; the mock hides the chips while a turn runs to win 42 px back.
- The sticky panel foot needs the panel to be `overflow: clip`, not `hidden`; `hidden` makes it a scroll container and breaks the stick. Chrome and WebKit both support `clip`.
- The fold (`IntersectionObserver` on the band) must not fight `useStickToBottom`: the bar is outside the scroll region so the log's height changes once per fold; the hook should re-measure on that change.
- The ring in the band adds a number-free grade that the chat card never had; if it reads as a score it may draw questions the Overview answers. Easy to drop.
- The password rule ("once per session") is drawn as one line; the Rust side must hold it or the line lies.
- The spiral avatar at 20 px is a 1.45-unit stroke in a 100 box, under 0.3 px on screen: it reads as a grey disc at 1x. The build may use the kit's rings glyph (`check-up.svg`) for the avatar at 1x and keep the spiral at 2x.
