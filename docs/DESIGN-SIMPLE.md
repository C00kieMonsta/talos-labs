# Talos Labs simplification design: one button and a chat

Current placement, 2026-10-25: chat shares its workspace with one Review, Watch and AI panel. Daily controls and incident actions live there. Main navigation has Guide, Security and Settings. Settings holds app preferences and advanced setup. The current contract is recorded in [UI-DESIGN-REVIEW](UI-DESIGN-REVIEW.md#current-workspace-25-october-2026). It replaces the earlier placement of AI, monitoring and software controls below.

The app today has two shells, a sidebar with five rows, a guided walk-through of up to nineteen screen kinds, a chat home that only some people see, a paywall screen, a welcome form and a menu bar window with nine rows. Users told the owner it is too complicated. This document cuts it to what they asked for: one home for everyone, one button that checks the Mac, one card with a tick list of what to do, one primary that does the ticked things, a chat around it, and a background watch that sends a light notification when something needs a look. The expert screens survive behind one "Details" link. Settings survive behind one gear.

The owner's words, verbatim (2026-10-18): "i receied a lot of feedback from users saying that it was too complicated, we need to simplify the UI/UX, users expect 1 button and a chat, where the first thing it does it, diagnosis the computer for threats, then select the actions to take like litereally multi select and that's it. then you have a background jobs tha runs in the back and checks regularly for threats and sends light notificatoins depending on the threat." This is TASKS row 40.

Superseded in part on 2026-10-20: the free version and the licence follow `docs/DESIGN-TIERS.md`. The free example in section 3 and section 8 below are rewritten to it; the rest of this document stands.

Nothing in `docs/SECURITY-MODEL.md` moves. Code collects and judges. The model names ids only. Every Mac-changing action is behind the person's tap and macOS's own dialog. The batch engine (`apps/desktop/src-tauri/src/fix/batch.rs`) runs several catalogue entries behind one tap and one dialog, and an item that needs a choice, a passphrase or a System Settings pane is never in a batch. The lines of the security model that change in wording are listed in section 13; none of them loosens a boundary. The owner's licence decisions of 2026-10-17 stand: AI is free once connected; the licence buys fixes beyond the free three, Check again and the menu bar watch.

This document extends `docs/DESIGN-CHAT.md`, `docs/DESIGN-CHAT-UI.md`, `docs/DESIGN-ITERATION-5.md` (sections 2, 7 and 8), `docs/DESIGN-WATCH.md` (section 5) and `docs/DESIGN-WATCH-WINDOW.md`, and retires most of `docs/DESIGN-V03.md` section 1. Where a built thing is deleted, the deletion is listed in section 7 with its tests and shots. Facts about the tree were checked on 2026-10-18 against the files named below, on the uncommitted checkout of both sessions. Line numbers are not quoted, because both sessions are editing.

## State of the tree this document starts from

- The chat home is built (TASKS 12 and 20): `apps/desktop/src/chat/**`, the `chat` phase of `apps/desktop/src/guided/state.ts`, `ChatBridge` in `apps/desktop/src/guided/chat-bridge.ts`, the transcript store, the recipe card (`ChatCard.tsx` with `data-recipe`, `packages/core/src/chat/recipe.ts`), the walk (`chat/walk.ts`, `controller.ts` `startWalk`), the chips (`chat/chips.ts`, four at most), the grammars (`chat/grammar.ts`, `chat/accept-grammar.ts`), the closing end message (`end_reached`). The home is the chat only when `settings.explainer.aiEnabled && settings.guided.chatHome && aiAvailableRecently(...)` (`apps/desktop/src/guided/landing.ts`); otherwise the walk-through.
- The sidebar is built in both shells (`apps/desktop/src/components/Sidebar.tsx`, `GuidedNavContext` in `guided/GuidedShell.tsx`, `NAV_ROUTES` and `sidebarKeyFor` in `App.tsx`). The strip holds the brand, Back and a title; no right-hand control except Cancel while scanning.
- The walk-through is built: `guided/screens/{Guided,PlanScreen,BatchStep,FixStep,ShowStep,PermissionStep,PaywallStep,AcceptScreen,WhatWillRun}.tsx`, `guided/{GuidedWelcome,SinceScreen,EndScreen,StepFrame,StepLine,WatchStrip}.tsx`, `guided/{actions,primary,effects,core}.ts`. The chat reaches the step machinery through the bridge, not through these screens.
- The expert shell is built: `screens/{Overview,Findings,FindingDetail,Settings,Welcome,Scanning}.tsx`, drawn by `App.tsx` for the routes `overview`, `findings`, `finding`, `settings`, and for the pre-onboarding Welcome when `settings.guided.home` is false.
- The menu bar watch is built with the window of DESIGN-WATCH-WINDOW (`apps/desktop/src/watch/WatchWindow.tsx`): status, two meta lines, the unreadable row, the judge line, the check-up row with "Up next", the ask field, the connect line, the item with "and N more", the source line, one primary, "Ask why this matters", the footer with two links. The notification fires on a transition into act now only (`apps/desktop/src-tauri/src/watch/notify.rs`, `cycle.rs` `conclude`).
- The journal is in progress (TASKS 39): `packages/core/src/journal/**` and `apps/desktop/src/journal/scope.ts` are in the tree; the "What did you check?" chip, the `JOURNAL` copy block and the typed forms of `docs/DESIGN-JOURNAL.md` section 5 are not yet.
- The harness (`apps/desktop/qa/harness.ts`) has 300 distinct shot names: 89 `chat-*`, 88 `guided-*`, 16 `watch-window-*`, 16 `daily-*`, 15 `settings-*`, 12 `overview-*`, 12 `finding-*`, 10 `fix-*`, 6 `findings-*`, 5 `scanning-*`, 4 `coverage-*`, 4 `permission-*`, 3 `welcome-*`, and 20 singles. The walk's shot count (light and dark, two sizes) is read at build time, not quoted here.

## Decisions taken where the brief left room

- **One home, one shell, no mode.** The chat screen is the home for everyone, with or without an AI. `settings.guided.home` and `settings.guided.chatHome` go. The walk-through goes as a mode; its step machinery stays because the chat's cards run on it. Why: two homes and a mode switch are the complication the users named; the chat already draws every step as a card.
- **With no AI the chat still answers.** The composer stays, and its placeholder says what the app can answer by itself: the chip actions typed in words, "leave the firewall alone", "later", "what did you check". A sentence the grammars do not match gets one line with one link to Connect. Why: a text field that does nothing is worse than none, and the grammars already exist (`chat/grammar.ts`, `accept-grammar.ts`, the chip-label match in `controller.ts` `chipFromText`).
- **The first run is one sentence and one button.** The brief says "1 button and a chat". The button alone tells a new person nothing about what will happen on their Mac, so one authored sentence sits above it: the existing `WELCOME.body` ("I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac."). No disclosure, no link, no composer, no chips, no gear until the button is pressed. The owner confirmed the sentence on 2026-10-18. The button is `READY.button`, "Check my Mac" (12 characters, already in `guided/copy.ts`).
- **The check-up is one line in the chat column.** The 17-row scanning screen goes. One `p.chat-progress` line counts the areas as the pacer reveals them, then reads "Nearly done." for the pacer's last phase; Cancel stays the strip's one icon button while scanning, as today. The old transcript is not kept on screen under the line: its cards would be tappable or greyed, both wrong; it is cleared as "Check again" clears it today.
- **The result card is the recipe card, grown.** It has a headline with the count and the grade word, then one list of every row in severity order, every row ticked. A row that needs a System Settings pane, a passphrase or a choice carries a short trailing note ("I'll show you where", "needs a password", "needs a choice"); the person never sees the split between what the batch runs and what the walk shows afterwards. Locked rows are plain rows with a lock glyph, after the ticked rows in the same list, with one unlock line under them. Then the password line when a ticked row needs it, one primary, one "Details" link. It is a new `ChatCard.kind`, `result`, drawn from the same `buildRecipe` document. Why: the recipe card already has the checkbox rows, the narrowing after a run, the walk through the later items and the harness shots; the result card adds the notes, the lock rows and the headline.
- **An untick means "not this time", nothing more.** Unticking writes nothing. A "Leave it alone" link appears beside every unticked row and lands the chat's existing accept card ("I can stop asking. Your Mac stays at risk until it's done.", primary "Leave it alone", link "No, keep asking"); the card's primary writes `accepted` (permanent, undone with "Ask me again" on the finding's Details page) and the row leaves the result card. Why: a permanent choice gets its one risk sentence and its one tap, as everywhere else in the chat; the snooze and "third Later asks" machinery belonged to a walk that no longer exists as a mode. The follow-up cards keep their "Do this later" link; the third-Later ask on them goes, because the untick and the row's "Leave it alone" cover it.
- **The primary is "Fix these for me".** The brief offers "Fix the ticked ones". The existing `BATCH.button` is shorter (16 characters), already pinned, and the ticks define "these". When only pane rows are ticked, the primary is `SHOW.button` "Show me where", because nothing will be fixed for them. Disabled with nothing ticked. The typed "do it for me" ticks every row and scrolls to the card; it never presses the primary.
- **The lock lives on the rows, and the paywall card goes.** Locked rows are drawn as plain rows with a lock glyph and no checkbox, after the ticked rows in the same list, in severity order. Under them one line: "5 more in the full version. Unlock" (the count is every lock drawn). "Unlock" opens the existing licence field in place, with the field's own "Buy a licence" link to the shop. `paywallSnoozedUntil` is no longer written or read. Why: a lock a person can see on the thing it locks needs no screen and no snooze, and a disabled checkbox reads as a broken control.
- **Three chips at most.** `MAX_CHIPS` becomes 3. The chips "Do it for me", "Show me the list" and "Where do I start?" leave the rows: the card's primary, the card's rows and the card's first ticked row are those things. Their ids and labels stay for the typed forms. "Your week" gains a chip id. Unlicensed, "Check again" is not offered as a chip (the typed form answers the one refusal line).
- **The opening is the card.** The since rows, the plan reading's model block and the end reading go from the chat. One meta line sits above the card: the "since last time" diff when it is non-empty, else the daily reading line; the daily word ("Calm.") is never drawn above a card with an urgent row, only the streak clause. The daily paragraph stays on "Your week" and the Overview. The plan reading call stays for the step lines under follow-up cards; the end reading call stops. Why: the owner asked for the headline and the card; a model paragraph above a list of checkboxes is the thing people scrolled past. The owner confirmed on 2026-10-18 that this reverses the readings asked for the day before (TASKS 10).
- **The expert screens stay behind "Details".** The Overview, the list and a finding are unchanged inside, reached from the card's one link and from the chat's "Details:" rows, and left with the strip's Back. Nothing else links to them: the sidebar goes, and the Overview's "Rescan" toolbar action goes (a check is started from the chat only). (Superseded by docs/DESIGN-HOME-V2.md "As built (2026-10-20, V1 pass)": the link reads "Full check-up" and every count is `tally.toFix.length`.)
- **Settings behind one gear.** The gear is the second icon-only control on a main-window screen, after the scan's Cancel (`button.icon-button` with a `title`), and the first outside a scan. DESIGN-WATCH-WINDOW's "no icon-only control" rule was written for the 320 px window's audience; the owner asked for a gear, so the rule gains the exception and the gear gets an `aria-label` and a `title`. Settings shrink to Your AI (with About you inside), the menu bar watch, Licence, Privacy, Developer mode, About.
- **The watch's login item follows the watch switch.** A background job that stops when the window closes is not a background job. "Keep an eye on my Mac from the menu bar" on writes the LaunchAgent (`autostart_enable`) and off removes it (`watch_set_enabled(false)` already does). The separate "Start when I log in" switch goes. The owner confirmed on 2026-10-18: one switch.
- **Notifications are graded by the rating.** Calm: nothing. Something to look at: at most one in any rolling 24 hours, fixed body, only on a transition from calm with an item to show. Act now: as today. The tap on either opens the main window on the chat with the watch card for the current rating. The notify switch is labelled "Tell me when something needs a look", because it now covers both grades. Why rolling 24 hours and not the local day: one timestamp in `watch.json` and one test with a fake clock, the same shape as the act ledger. The wording and the cadence stand as written (coordinator, 2026-10-18).
- **The window is four rows.** The state word, one line, one button, "Open Talos Labs". The one line is the judge's sentence when the judge rated the shown rating (no badge), else the authored line (checked-ago on calm and paused, the top item's headline on look and act, the empty-look count line). The check-up row, "Up next", the ask field, the connect line, the unreadable row, the source line and the ask link go. The judge keeps running in Rust (it rates and picks probes), so the window keeps its AI at zero cost (coordinator, 2026-10-18).
- **Stopped and failed are chat lines.** "I stopped before the end." with "Check again", and "I couldn't finish checking." with "Try again", drawn as the first-run message is: one line, one primary. No separate screens. Both buttons complete a free check, licensed or not.
- **"Check again" in the chat is paid; the check on every open is free.** The owner's decision of 2026-10-17 (TASKS 14) stands, confirmed on 2026-10-18. Unlicensed, the chip is not offered; the typed form answers the one refusal line.

## 1. One home for everyone

### What the person sees

First launch, before the press (no strip control, no sidebar, no composer):

> Talos Labs
>
> I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac.
> [Check my Mac]

After the press, the same column:

> Talos Labs                                                  ⚙ (not yet; Cancel ✕ while scanning)
>
> ◌ Checking your Mac. 6 of 17 areas.

Then "Nearly done." for the pacer's last phase, then the result card (section 3). From the second launch on, the check starts on its own as the app opens and the column goes straight to the progress line. The gear appears in the strip once `settings.onboarded` is true and the scan is not running.

With no AI connected, after the result card, once per 14 days:

> Connect your AI to ask me things from here. Connect my AI ›

and the composer reads "Ask what is urgent, or what I checked." With an AI connected the composer reads "Ask me, or tell me what to do." as today. There is never a screen before the check, and the Connect screen is only reached from that line, from Settings, or from the chat's `change_ai` card.

### What the code does

- `apps/desktop/src/app/router.ts`: `Route` gains `{ name: "home" }`. `HOME` is `{ name: "home" }`. `returnTo` on `connect`, `fishy`, `coverage` and `week` may be `home`. `BACK_LABELS.home` is "Home" (`apps/desktop/src/app/labels.ts`). `NAV_LABELS`, `NAV_ROUTES`, `SidebarKey`, `NavKey`'s sidebar use and `sidebarKeyFor` go. `{ name: "guided" }` and `{ name: "chat" }` stay in `Route` until P2 as aliases of `home`: `useRouter` folds both to `HOME` on `navigate`, `root` and `returnTo`, so every reader outside B's P0 list compiles and lands on the home. The readers, by owner: B, `App.tsx` (`NAV_ROUTES`, `useRouter`'s initial route, the `connect.open` calls), `app/router.test.ts`, `guided/GuidedShell.test.tsx`, `guided/EndScreen.tsx` and `EndScreen.test.ts`, `guided/ExplainPanel.tsx` and `ExplainPanel.test.tsx`, `guided/screens/Guided.tsx`, `chat/routes.ts` (`CHAT_ROUTE`), `chat/useChat.ts`, `chat/reduce.ts`, `chat/ChatComposer.tsx` and `ChatComposer.test.tsx`; A, `daily/WeekScreen.tsx` and `WeekScreen.test.tsx`, `guided/fishy/useFishy.test.ts`, `scan/useAiConnect.test.ts`. P2 deletes the two members and B's readers; A's three files change their literal to `HOME` in P5. The watch port's `WatchOpenScreen` `"chat"` is a different word and stays.
- `apps/desktop/src/guided/state.ts`: `GuidedPhase` gains `first_run`. `GuidedPhase`, `StepState` and `GuidedController` stay whole through P0 and P1, because the walk-through files still compile until P2 (`runShow.ts`, `core.ts`, `effects.ts`, `actions.ts`, `primary.ts`, `chat-bridge.ts`, `landing.ts`, `useGuided.ts`, `App.tsx`'s `hasPlan`, `screens/Settings.tsx`'s `GuidedDevBlock`, the step screens, `Guided.tsx`, `PlanScreen`, `EndScreen`, `SinceScreen` and their tests read the kinds `welcome`, `since`, `plan`, `step` and `end`). In P2, with those readers deleted: `GuidedPhase` becomes `first_run | scanning | stopped | failed | chat`; `StepState` loses `question`, `later_flash` and `ask_accept`, the rest stays for the readers in `runFix.ts`, `runBatch.ts`, `runShow.ts`, `runPermission.ts` and for `ChatSettledState`; `GuidedController` becomes `{ phase, start(), chat }`; `ChatBridge` loses `resumed`, `stepByStep()`, `leaveChat()`, `toChat()` and `snoozePaywall()`; `unlock()` stays for the licence field on the card.
- `apps/desktop/src/guided/landing.ts`: `landed()` always sets the `chat` phase. The `chatHome` decision, `aiAvailableRecently` (from `packages/core/src/guided/memory.ts`), `core.resume` and the `since`, `plan` and `end` branches go. `rebuilt()` keeps the `chat` case only. `requestPlanBrief` stays (the step lines); the end reading request, `requestEndBrief` in `chat/useChat.ts` (the `brief("end", ...)` call) and its caller in `controller.ts` `endIfDone`, goes in P1.
- `apps/desktop/src/guided/useGuided.ts`: the initial phase is `first_run` when `!settings.onboarded`, else `scanning` (the `autoScan` read goes). The Enter-key handler for the step primary goes. `progress` goes.
- New `apps/desktop/src/guided/screens/Home.tsx`: `first_run`, `stopped` and `failed` draw `ChatStart`; `scanning` draws `ChatProgress`; `chat` draws `ChatScreen`; the kinds P2 removes draw nothing until then. `Guided.tsx` stays compiled and unreachable until P2 deletes it (section 7).
- New `apps/desktop/src/chat/ChatStart.tsx`: `div.chat` with one `div.chat-app` (the sentence, or the stopped or failed headline) and one `button.button.button-primary.chat-start` ("Check my Mac", "Check again" or "Try again"). Developer mode adds the `SCAN_ERROR_LABELS` line on `failed`. No foot, no status element beyond the one `ChatStatus`.
- New `apps/desktop/src/chat/ChatProgress.tsx`: `div.chat` with `div.chat-app` holding `p.chat-progress[role="status"]`: the spinner icon (`ICONS.spinner`, static under reduced motion) and the line built from `useScanPacer` (`CHAT.progress` with `revealed` and `SECTION_KEYS.length`, then `CHAT.progressPreparing` in the `preparing` phase). The Automation prompt during the `loginItems` row reads `CHAT.progressPrompting` on the same line. `PROMPTING_ROW_COPY` and `PREPARING_COPY` move from `screens/Scanning.tsx` to `CHAT.progressPrompting` and `CHAT.progressPreparing` in this package, so `screens.test.ts` loses its `Scanning` import in the same commit (A's file, region-local, section 12). The pacer, its timing and `foundSoFar` stay in `scan/useScanPacer.ts`; `screens/Scanning.tsx` goes.
- `apps/desktop/src/App.tsx`: one branch for `home` (the guided shell, bare of sidebar); the `connect`, `fishy`, `coverage` and `week` branches unchanged minus `GuidedNavContext`; the expert branch for `overview`, `findings`, `finding` and `settings` keeps `ExpertTitlebar` and `.shell-body` and drops the `Sidebar`. The pre-onboarding branches collapse into the `home` branch (`ChatStart` is a phase, not a shell). `ScanningShell` goes: the strip's Cancel is drawn by `GuidedShell` from a new `scanning` prop (`actions` as today), and the `home` branch passes it while `scanning` is true. The `leaveChat` effect, the `onChatRoute` effect, `useAiLastAvailable`, `guidedHome`, `showChat`, `items`, `onSelect`, `nav`, the `RouteToolbar` Rescan action and the `continueNote.kind === "fda"` expert branch go. `launchScan` requires `settings.onboarded` only. `onWelcomeStart` becomes `onStart`: `updateSettings({ onboarded: true })` then `guided.start()`.
- `apps/desktop/src/guided/GuidedShell.tsx`: `GuidedNavContext` and `GuidedNav` go; the shell is always `shell-bare` in layout (the `.shell-body` grid has one column). The strip draws the brand, Back when `router.canGoBack`, the title, then at the right either the scan's Cancel (`actions`, already `button.icon-button` with a `title`) or the gear: `button.icon-button.strip-gear` with `Icon icon={ICONS.settings}`, `aria-label` "Settings", `title` "Settings", hidden on the `settings` route and before `onboarded`. `ExpertTitlebar` in `App.tsx` draws the same gear through a shared `StripGear` component (`apps/desktop/src/components/StripGear.tsx`).
- `apps/desktop/src/settings/index.ts`: `GuidedSettings` and `AppSettings.guided` go in P0; `parseSettings` ignores a stored `guided` block. The readers, by owner: B, `App.tsx` (`useRouter`'s initial route, `launchScan`'s `autoScan` and `home` reads, the `fda` continue branch, `guidedHome`), `guided/useGuided.ts`, `guided/landing.ts`, `guided/shell.test.ts`, `guided/useGuided.chat.test.ts`, `app/App.test.ts`, `app/App.reopen.test.ts`, `app/demo-boot.test.ts`, `settings/index.test.ts`; A, `screens/Settings.tsx` (`CheckUpSection`), `app/labels.ts` (`CHECKUP_SETTINGS`). `WatchSettings.startAtLogin` stays typed until P5 (section 6): its readers are all A's (`watch/useWatch.ts` and its test, `watch/watch-controller.ts`, `screens/WatchSection.tsx` and its test, `watch/WatchWindow.tsx` and its test, `guided/copy.ts` `WATCH.startAtLogin` and `WATCH_SETTINGS.startAtLogin`) plus `settings/index.ts` and its test, and P5 removes the field with them.
- `apps/desktop/src/guided/continue.ts`: the continue kind `guided` becomes `home`; `readContinue` accepts `guided` as `home` for one version. The writers: `guided/runPermission.ts` (B, P0), `app/demo-boot.ts` `continueGuided` and `demo-boot.test.ts` (A's file, B's region-local edit in P0, section 12), `qa/harness.ts` (the note assertion, B's region).
- `packages/core/src/guided/memory.ts`: `aiLastAvailable`, `AI_LAST_AVAILABLE_TTL_MS`, `aiAvailableRecently` and `paywallSnoozedUntil` stay in `GuidedMemory`, parsed and ignored, until P2; `parseGuidedMemory` then drops both fields silently and `packages/core/src/guided/index.ts` and `packages/core/src/index.ts` drop the re-exports. The readers of `aiLastAvailable`: `scan/useAiLastAvailable.ts` and its test (B, deleted P0), `guided/landing.ts` (B, P0), `guided/useGuided.chat.test.ts` (B, P0), `app/demo-boot.test.ts` (A's file, B's region-local edit), `packages/core/test/guided/memory.test.ts` (P2), `qa/harness.ts` and `qa/motion.ts` memory fixtures (B, P0). The readers of `paywallSnoozedUntil`: `packages/core/src/guided/plan.ts` (the `paywall` step's snooze clause; unassigned by the earlier splits, B's region-local edit in P2, section 12), `guided/chat-bridge.ts` (`stillSnoozed` and `snoozePaywall`, P2), `guided/actions.ts` (deleted P2), `guided/useGuided.steps.test.ts` (deleted P2), `packages/core/test/guided/{memory,plan-memory,accepted}.test.ts` (P2), `qa/harness.ts` memory fixture (B, P0).
- `apps/desktop/src/chat/useChat.ts`: the composer state gains `noAi: boolean` from `!aiUsable` (through `useApp`); `ChatComposer.tsx` reads `CHAT.placeholderNoAi` when set. `controller.send()` with `noAi` and no grammar match dispatches `notice_added` with `CHAT.noAi` and the way out `{ kind: "link", label: CHAT.connectLink, route: { name: "connect", returnTo: { name: "home" } } }` (`WATCH_WINDOW.connectLink` moved), and makes no call. The connect invitation: after `opened`, when `!aiUsable` and `memory.aiAskedAt` is null or older than `AI_ASK_AGAIN_MS` (14 days, the Connect screen's constant), the hook dispatches `notice_added` with `WATCH_WINDOW.connectLine` (moved to `CHAT.connectLine`) and the same way out, and writes `aiAskedAt` so the line is not drawn again for 14 days.

### Contracts

```ts
// apps/desktop/src/app/router.ts (B); "guided" and "chat" are aliases of "home" until P2, then go
export type Route = { name: "home" } | { name: "guided" } | { name: "chat" } | { name: "overview" } | { name: "findings"; ... } | { name: "finding"; ruleId } | { name: "settings" } | { name: "connect"; returnTo } | { name: "fishy"; returnTo; start? } | { name: "coverage"; returnTo } | { name: "week"; returnTo };
export const HOME: Route = { name: "home" };

// apps/desktop/src/guided/state.ts (B), the shape after P2; P0 adds first_run and keeps the rest
export type GuidedPhase =
  | { readonly kind: "first_run" }
  | { readonly kind: "scanning" }
  | { readonly kind: "stopped"; readonly cancelled?: boolean }
  | { readonly kind: "failed"; readonly error: ScanError }
  | { readonly kind: "chat"; readonly plan: GuidedPlan; readonly diff: ReportDiff | null; readonly active: GuidedStep | null; readonly walking: boolean; readonly reminders: readonly RuleId[] };
export interface GuidedController { readonly phase: GuidedPhase; start(): void; readonly chat: ChatBridge; }

// apps/desktop/src/guided/GuidedShell.tsx (B)
GuidedShell({ title?, actions?, inactive, hero?, back?, gear: boolean, children })

// apps/desktop/src/components/StripGear.tsx (B)
StripGear({ onOpen })   // button.icon-button.strip-gear, aria-label "Settings", title "Settings"
```

### Files

Session B: `app/router.ts`, `router.test.ts`, `app/labels.ts` (`BACK_LABELS`, the `NAV_*` removal), `guided/state.ts`, `guided/useGuided.ts`, `useGuided.chat.test.ts`, `guided/landing.ts`, `landing.test.ts`, `guided/continue.ts`, `continue.test.ts`, `guided/runPermission.ts` (the continue kind), `guided/chat-bridge.ts`, `guided/screens/Home.tsx` (new), `guided/GuidedShell.tsx`, `GuidedShell.test.tsx`, `shell.test.ts`, `components/StripGear.tsx` (new), `components/Sidebar.tsx` and `Sidebar.test.ts` (deleted), `chat/ChatStart.tsx` (new, with `ChatStart.test.tsx`), `chat/ChatProgress.tsx` (new, with `ChatProgress.test.tsx`), `chat/ChatComposer.tsx`, `chat/useChat.ts`, `chat/controller.ts`, `chat/state.ts` (`WayOut`), `scan/useAiLastAvailable.ts` (deleted, with its test), `settings/index.ts` and `index.test.ts` (the `guided` block, region-local, list sent to A first), `screens/Scanning.tsx` (deleted, region-local, list sent to A first), `screens/Welcome.tsx` (deleted, same), `screens/screens.test.ts` (the `Scanning` and `Welcome` cases, same), `app/demo-boot.ts` and `demo-boot.test.ts` (the continue kind and the memory fixture, same), `App.tsx` (the shell, route, sidebar, welcome and `RouteToolbar` regions), `App.test.ts`, `App.reopen.test.ts`, `styles/{base,guided,chat,components}.css`, `qa/harness.ts` (the guided, chat and shell regions), `qa/motion.ts` (the memory fixture), `docs/SECURITY-MODEL.md` Data at rest rows for Settings and Guided memory.
Session A: `screens/Settings.tsx` (the `CheckUpSection` deletion lands in A's Settings package, section 5; until then it reads a settings field that no longer exists, so B's P0 commit replaces its three switches with nothing as a region-local edit and A takes the section from there). `GuidedDevBlock` in the same file keeps compiling, because the phase kinds it reads stay until P2.

### Tests and shots

- `router.test.ts`: `home` is the root; Back labels read "Back to Home" from the Overview and from a finding opened from the chat; `navigate({ name: "guided" })` and `navigate({ name: "chat" })` land on `home` until P2 deletes the aliases and the cases.
- `landing.test.ts`: `landed()` sets `chat` with AI off, with AI on, with a diff, with nothing to fix; never `plan`, `since` or `end`.
- `useGuided.chat.test.ts`: the initial phase is `first_run` before onboarding and `scanning` after; `start()` from `first_run`, `stopped` and `failed`.
- `ChatStart.test.tsx`: one `.button-primary`, no `.chat-foot`, no `.guided-link`; the three variants.
- `ChatProgress.test.tsx`: the line reads "Checking your Mac. 0 of 17 areas." at `revealed` 0, "6 of 17" at 6, "Nearly done." in the `preparing` phase, `CHAT.progressPrompting` while prompting; one `[role="status"]` on the page.
- `useChat.test.tsx`: with `aiUsable` false the placeholder is `CHAT.placeholderNoAi`, a typed sentence with no grammar match draws `CHAT.noAi` with one link and makes no call, "what is urgent" still answers; the connect line draws once and writes `aiAskedAt`, and not within 14 days.
- `App.test.ts`: no `aside.sidebar` anywhere; the gear on every onboarded screen except Settings and while scanning; the gear navigates to `settings`; Cmd+, still works; no Rescan action on the Overview or the list.
- Harness: new `home-first-run` (900x600 too), `home-progress` (`pace` real, volatile), `home-progress-prompting`, `home-progress-reduced`, `home-stopped`, `home-failed`, `home-no-ai-composer`, `home-no-ai-refusal`, `home-connect-line`, `home-gear`, `home-wide` (1512x900, the column centred at `(width - 560) / 2`). `assertWide` loses the sidebar term. `nav()` goes; the walks that used it reach screens through the gear and the card's "Details" link. Every remaining shot re-baselines once (the sidebar is gone from all of them).

### Security model

Data at rest, `Settings` row: "the onboarded flag, the two check-up switches" becomes "the onboarded flag"; `talos.continue` holds the kind `home`; the watch keys lose `watch.startAtLogin`. `Guided memory` row: "the paywall and permission snooze dates" becomes "the permission snooze date"; `aiLastAvailable` is not named (it never was) and goes. No boundary moves.

## 2. The diagnosis in the chat

### What the person sees

The progress line of section 1 while the check runs. When the plan holds the Full Disk Access step (rule 028 `unknown` with `needs_full_disk_access`, not asked in 30 days), one line under the result card:

> I couldn't check your web browser. macOS needs one switch flipped. Show me where ›

Tap "Show me where": the pane opens and the line becomes "I've opened the right page. Find Talos Labs in the list and switch it on." (on a dev build, `DEV_BUILD_FDA_COPY` instead of the second sentence). When macOS needs a relaunch (`reopen_needed`): "Nearly there. macOS applies this once Talos Labs reopens. Quit and reopen ›". On the relaunch the check runs and the result card lands with the browser rows read. When the grant lands without a relaunch: "Done. I'll check your browser now." and the browsers section is re-read for free.

### What the code does

- The permission step stays in `buildGuidedPlan` (`packages/core/src/guided/plan.ts`); the chat draws it as a `notice`, never a card, so the result card keeps the one primary.
- `apps/desktop/src/chat/state.ts`: `WayOut` gains `{ kind: "action"; label: string; action: "permission" | "reopen" }`. `ChatNotice.tsx` takes `onChip` and `onNavigate` today; it gains `onAction(action)` and draws the new kind as `button.guided-link` calling it. `ChatHandlers` (`chat/handlers.ts`) gains `permission()` and `reopen()`, which `ChatScreen` wires to `onAction`.
- `apps/desktop/src/chat/useChat.ts`: after `opened`, when `plan.steps` holds `permission:full_disk_access` and `bridge.permission` is `not_granted`, dispatch `notice_added` with `PERMISSION.line` and the `permission` way out, and write `permissionAskedAt.full_disk_access` through the bridge (`later(step)` writes it today; the bridge gains `markPermissionAsked()`). The hook mirrors `bridge.permission` into the notice: `watching` replaces the text with `PERMISSION.opened` plus `PERMISSION.where` and no way out; `reopen_needed` replaces it with `PERMISSION.nearly` plus `PERMISSION.reopenBody` and the `reopen` way out; `granted` replaces it with `PERMISSION.granted`. The hook calls no recheck: `scan/useCapabilityPoll.ts` already rechecks `["browsers"]` on a grant, and a second call would double it. A `notice_replaced { id, text, wayOut }` action is added to the reducer.
- `controller.permission()` calls `bridge.run(permissionStep)` (today's path in `guided/runPermission.ts` `startPermission`: the continue note, then the pane; the note's kind becomes `home`); `controller.reopen()` calls `bridge.reopen()`, a new bridge member wrapping `reopenForPermission` in the same file.
- The Automation permission stays a Settings row (Privacy), as DESIGN-V03 decided.

### Contracts

```ts
// apps/desktop/src/chat/state.ts (B)
export type WayOut = { kind: "chip"; label; action: ChipId } | { kind: "link"; label; route: Route } | { kind: "action"; label; action: "permission" | "reopen" } | null;
// ChatAction gains
| { readonly type: "notice_replaced"; readonly id: string; readonly text: string; readonly wayOut: WayOut }
// apps/desktop/src/guided/state.ts (B), ChatBridge gains
markPermissionAsked(): void;
reopen(): void;
// apps/desktop/src/chat/handlers.ts (B), ChatHandlers gains
permission(): void;
reopen(): void;
// apps/desktop/src/chat/ChatNotice.tsx (B)
ChatNotice({ message, onChip, onNavigate, onAction })
```

### Files, tests, shots

Session B: `chat/{state,reduce,controller,useChat,handlers,ChatNotice,ChatScreen}.ts(x)`, `guided/chat-bridge.ts`, `guided/runPermission.ts` (the continue kind `home` in P0; the `phase.kind !== "step"` guard in `observePermission` becomes a `chat` guard in P2, when the step phase goes), `guided/copy.ts` (`PERMISSION.line`). Tests: `useChat.test.tsx` draws the line only with the step and `not_granted`, writes `permissionAskedAt`, mirrors the four states, makes no call and no `recheck`; `state.test.ts` `notice_replaced`. Harness: `home-permission-line`, `home-permission-watching`, `home-permission-reopen` replace `guided-permission`, `guided-permission-watching`, `guided-permission-reopen`; `permission-*` (the Settings rows) re-baseline. Security model: none.

## 3. The result card

### What the person sees

Both examples are the dev-machine fixture (`packages/core/src/fixtures/dev-machine.ts`), whose plan is pinned in `packages/core/test/guided/plan.test.ts`: licensed, a batch of 002, 032, 003 and 011, the 022 fix with its folder choice, the 026, 001 and 010 panes, the permission step; unlicensed, the free three 001, 002 and 010 (`apps/desktop/src/app/gate.test.ts`) and five locked rows, 003, 011, 022, 026 and 032. Rule 029 is in `plan.technical` on this profile and 014 in `plan.leftAlone`; neither is a row. The rows sit in one list in severity order (critical, high, medium, low), then by points and catalogue order within a severity, as the plan's `byPoints` sorts.

Licensed, after the check, with a diff:

> Since last time: 2 fixed, 1 new.
> ┌────────────────────────────────────────────────────────────┐
> │ 8 things to fix. Your Mac: Poor.                           │
> │ ⛔ One of these is urgent.                                  │
> │                                                            │
> │  ☑ ⛔ Your disk is not locked              I'll show you where │
> │  ☑ The firewall is off                                     │
> │  ☑ An update is waiting                   I'll show you where │
> │  ☑ A shared folder has no password            needs a choice │
> │  ☑ Your Mac has no backup                 I'll show you where │
> │  ☑ Anyone nearby can send you files                        │
> │  ☑ Your Mac answers strangers on the network               │
> │  ☑ App Store apps do not update on their own               │
> │                                                            │
> │  macOS asks for your password once. I never see it.        │
> │                                                            │
> │                  [ Fix these for me ]                      │
> │                        Details                             │
> └────────────────────────────────────────────────────────────┘
> [What is urgent?] [What did you check?] [Your week]

Without a diff the one meta line is the daily line. Above this card it reads "Day 3 of nothing changed." (the streak clause alone), because the daily word "Calm." never sits above a card with an urgent row; above a card with no urgent row it reads "Today: ◎ Calm. Day 3 of nothing changed." as DESIGN-DAILY section 3 draws it. A row with a login key to protect (rule 029, on a technical profile) carries "needs a password". An unticked row gains a "Leave it alone" link at its right in place of the note:

> │  ☐ Your Mac has no backup                     Leave it alone │

Unlicensed, the same Mac:

> ┌────────────────────────────────────────────────────────────┐
> │ 8 things to fix. Your Mac: At risk.                        │
> │ ⛔ This one is urgent.                                      │
> │                                                            │
> │  ☑ ⛔ Your disk is not locked              I'll show you where │
> │  7 more things to fix in the full version. Unlock ›        │
> │                                                            │
> │                  [ Show me where ]                         │
> │                      Full check-up                         │
> └────────────────────────────────────────────────────────────┘

As built on 2026-10-21 (`docs/DESIGN-TIERS.md` section 1.1): free names the critical items only, and the person fixes those in System Settings; nothing is fixed in the app. Every other item to fix is one count line. "Unlock" opens, in place under the line, the existing licence field (`components/LicenceField.tsx`) with its own "Buy a licence" link to the shop; there is no second Buy button. A valid key re-draws the card with every row drawn and ticked and the primary "Fix these for me". With nothing critical failing (FileVault on) no row is drawn, the line reads "All 7 are in the full version.", and the primary is "Full check-up".

Tap "Fix these for me": the primary and the link go, the ticked rows become a plain list, the activity rows draw under it ("Getting ready", "Fixing 4 things · your password", "Checking it worked"), macOS asks once, then each batch row reads done or did not change, with "Done. 4 things fixed." Then the noted rows land live as cards, one at a time, each with its own primary and macOS's own dialog where needed, exactly the follow-up cards of DESIGN-ITERATION-5 section 8 ("the walk"): on this Mac the folder choice, then the backup question, then the two panes that may restart the Mac, in plan order. The person never sees the split between the batch and the walk; the controller does. A batch row that did not change becomes a show card in the walk when it has a pane. When the last settles:

> 6 fixed, 2 still open. I'll keep checking from the menu bar.
> [Check again] [What did you check?] [Write this up]

Typing "do it for me" or "fix everything" while the card is idle ticks every row and scrolls the card into view; the primary is still the person's tap.

### What the code does

- `packages/core/src/chat/transcript.ts` (B): `ChatCard.kind` gains `"result"`. `CARD_KIND_FOR` is unchanged (no intent maps to it; the opening draws it).
- `apps/desktop/src/chat/state.ts` (B): `RecipeCardState` gains `tickedLater: readonly RuleId[]` (the ticked ids among `document.later` whose reason is `needs_choice`, `needs_passphrase` or `settings_link`; the person sees one tick list, the state keeps the two sets the controller needs). `CardSeed.recipe` is reused for the result card. `ChatAction` gains `recipe_toggled_later { cardId, ruleId }`, `recipe_ticked_all { cardId }` (the typed form), `row_left_alone { cardId, ruleId }` (removes the row after the accept card's primary) and `recipe_unlocked { cardId, document }`. `ChatState` gains `walkFilter: readonly RuleId[] | null`, set by `walk_started` and cleared by `walk_ended`. `card_result` and `recipe_narrowed` already narrow the rows after a run.
- `apps/desktop/src/chat/cards.ts` (B): `resultSeed(plan, allowed, report, licensed)` builds the seed: `document` from `buildRecipe(plan, allowed, { reportId }, null)`, `ticked = document.run`, `tickedLater` = every later id with a row reason, `locked = document.locked`. `cardContent` for `result`: `headline` from `RESULT.title` (count and `GRADE_LABELS[report.score.grade]`; the variants in section 9), `urgent` when any row's rule is critical, `rows` (one list, new field: `{ ruleId, text, severity, note: "show" | "password" | "choice" | null, locked: boolean }[]`, the ticked and unlocked rows first in severity order, then the locked rows in severity order; the plain `checklist` and `later` string lists stay for the mid-chat recipe card), `meta` the password line when any ticked run row has `needsPassword` (contract 5 of DESIGN-ITERATION-5), `primary` `BATCH.button` when `ticked.length > 0` or any ticked row has reason `needs_choice` or `needs_passphrase`, else `SHOW.button`, `link` `END.details`, `foot` null. The count is `document.run.length` plus the noted rows plus `document.locked.length`. (Superseded by docs/DESIGN-HOME-V2.md "As built (2026-10-20, V1 pass)": the link reads "Full check-up" and every count is `tally.toFix.length`.)
- `apps/desktop/src/chat/ChatCard.tsx` (B): the `result` kind draws, in order: the headline (with the critical icon when urgent), the urgent line, one `ul.guided-list.recipe-list[data-result]`: a ticked or unticked row is `li.guided-row` with the checkbox, the headline, the severity icon on a critical or high row, then `span.chat-row-note` with `RESULT.noteShow`, `RESULT.notePassword` or `RESULT.noteChoice` while ticked, or `button.chat-row-link` "Leave it alone" (`handlers.leaveAloneRow(cardId, ruleId)`) while unticked; a locked row is `li.guided-row.chat-row-locked` with `Icon ICONS.lock`, the headline, no checkbox and no note; after the locked rows `p.chat-card-meta.chat-unlock` with `CHAT.moreLocked` and `button.chat-row-link` "Unlock" that toggles `div.guided-licence`, the existing `LicenceField` with `onUnlocked` → `handlers.licenceAccepted(cardId)` and `onBuy` → `adapters.fixes.openBuyPage()` (the field draws its own "Buy a licence" link; nothing else is added); then the password meta, the primary, the link. `ChatCard.tsx` computes `needsPassword` for the `batch` kind only today; the `result` kind computes it the same way over the ticked run rows. The per-row link is not a `.guided-link`, so the card keeps at most one. The lock rows and the unlock line are drawn only when `document.locked` is non-empty and the person is unlicensed.
- `apps/desktop/src/chat/controller.ts` (B): `primary` for `result`: refuse while the scan is busy; `run = ticked ∩ allowed.batch`; `laterSteps` = the plan's steps whose rule is in `tickedLater`, in plan order; when `run` is non-empty, `startStep(card, stepForIntent(batch narrowed to run))` and `scheduleWalk(tickedLater)` after the settle; when `run` is empty and `laterSteps` is non-empty, `startWalk(label, [seedForStep(laterSteps[0])])` with the rest queued; when both are empty the primary is disabled and nothing runs. `scheduleWalk` takes no argument today and `walkNext` ignores ticks, so an unticked row would land as the next card: `scheduleWalk(filter)` sets `walkFilter`, and `walkNext` skips a step whose rules are not all in it (null means every step, the model recipe's walk as today). `leaveAloneRow(cardId, ruleId)` answers with the accept card, exactly as the `leave_alone` chip does (`answer([{ card: { kind: "accept", ruleId, ruleIds: [ruleId], severity } }])`); the accept card's primary runs the existing `accept` case (`bridge.accept([ruleId])`, `note("accepted", [ruleId])`) and then dispatches `row_left_alone { cardId, ruleId }`; its link "No, keep asking" resolves the accept card and leaves the row unticked. `licenceAccepted(cardId)`: `bridge.unlock()` then `recipe_unlocked { cardId, document }` with the new `allowed.batch` and the locks removed. The third-Later ask (`asked` in the `later` case) goes: a follow-up card's "Do this later" writes the snooze and nothing counts towards an accept question.
- The typed forms "do it for me" and "fix everything" (`grammar.ts`, a `do_it_for_me` case): while the result card is idle, dispatch `recipe_ticked_all { cardId }` and `scrollTo(cardId)` (`chat/scroll.ts`); no primary call, no batch, no dialog. With no idle result card the sentence falls through to the model as today.
- The closing line replaces `end_reached`'s groups: `endIfDone()` dispatches `end_reached` with `title` from `RESULT.closing` (fixed = `bridge.fixed.length`, open = `bridge.undone().length + (licensed ? 0 : plan.locked.length)`), `body` `WATCH_ON.nextTime` when the watch is active else `END.nextTime`, `groups: []`, `brief: null`; its `requestEndBrief` call goes with the member. `ChatApp.tsx` draws no groups when empty. `END.chosen`, `END.leftAlone`, `END.technical`, `END.waiting`, `END.locked` are no longer drawn in the chat (the Overview and Settings Privacy keep them).
- `apps/desktop/src/chat/reduce.ts` (B): `opened` builds the app message with `headline: null`, `label: "opening"` and one meta line: `meta: { kind: "since", text }` (`CHAT.sinceLine` from the diff counts) when the diff is non-empty, else `{ kind: "daily", urgent }`, which `ChatApp.tsx` draws as `DailyCard` with `size="line"` and the word dropped when `urgent`; then lands `action.resultSeed` as the live card. `body` and `reading` are null on the opening. `openingStep` goes. `announce` reads the card's headline. `step_appended` goes with `resumed`.
- The urgent item: the chip "What is urgent?" answers with `CHAT.urgentLead`, the item's why, and its card as a row (`rowsOnly: true` while the result card is idle); a tapped row promotes and the result card demotes to a row reading "I can fix N things for you now." (`recipeRow`, existing). Every model intent card lands as a row while the result card is idle, for the same reason; once the result card has resolved, the existing rules apply.
- `packages/core/src/chat/recipe.ts` (A): unchanged. `buildAllowed` (A's edit from iteration 5) already bars accepted ids.

### Contracts

```ts
// apps/desktop/src/chat/state.ts (B)
export interface RecipeCardState { readonly document: RecipeDocument; readonly ticked: readonly RuleId[]; readonly tickedLater: readonly RuleId[]; }
// ChatAction gains
| { type: "recipe_toggled_later"; cardId; ruleId }
| { type: "recipe_ticked_all"; cardId }
| { type: "row_left_alone"; at; cardId; ruleId }
| { type: "recipe_unlocked"; at; cardId; document: RecipeDocument }
// ChatState gains
readonly walkFilter: readonly RuleId[] | null;
// apps/desktop/src/chat/cards.ts (B)
export function resultSeed(plan: GuidedPlan, allowed: Allowed, report: ScanReport, licensed: boolean): CardSeed;
// CardContent gains
readonly rows: readonly { ruleId: RuleId; text: string; severity: Severity; note: "show" | "password" | "choice" | null; locked: boolean }[];
// apps/desktop/src/chat/handlers.ts (B), ChatHandlers gains
toggleLater(cardId: string, ruleId: RuleId): void;
leaveAloneRow(cardId: string, ruleId: RuleId): void;
unlockToggle(cardId: string): void;
// apps/desktop/src/chat/useChat.ts (B), ControllerDeps
scheduleWalk(filter: readonly RuleId[] | null): void;
// packages/core/src/chat/transcript.ts (B)
ChatCard["kind"] gains "result"
```

The DOM, pinned by the harness: `div.chat-card[data-kind="result"]` with `h2.chat-card-headline`, one `ul.recipe-list[data-result]`, `li.guided-row` per ticked or unticked row with `span.chat-row-note` or `button.chat-row-link`, `li.chat-row-locked` per locked row (no `input`), `p.chat-unlock` with `button.chat-row-link`, `div.guided-licence` while open, `p.chat-card-meta` (password), one `button.button-primary`, one `button.guided-link`.

### Files, tests, shots

Session B: `chat/{state,reduce,cards,controller,handlers,grammar,scroll,walk,ChatCard,ChatApp,useChat,chips}.ts(x)`, `packages/core/src/chat/transcript.ts` (the one kind row), `guided/copy.ts` (`RESULT`), `styles/chat.css` (`.chat-row-locked`, `.chat-row-note`, `.chat-unlock`, `.chat-row-link`, `.recipe-list[data-result]`), `guided/chat-bridge.ts` (`endPlan` stays), `qa/harness.ts` (chat region, including `walkChatWebKit`).
Tests: `cards.test.ts` (`resultSeed` on the licensed and unlicensed dev machine: the eight rows in severity order, the notes on 001, 010, 026 and 022, the five locked rows after the ticked ones, the count, the primary label with and without ticks, the password meta); `state.test.ts` (the four new actions and `walkFilter`); `useChat.test.tsx` and `useChat.recipe.test.tsx` (the opening lands the result card and no other card; unticking a run row drops it from the `fix_preview_batch` argument; unticking a noted row keeps it out of the walk, and `walkNext` skips it; "Leave it alone" on a row lands the accept card with no call, its primary accepts and removes the row, its link leaves the row unticked; a typed "do it for me" ticks every row, scrolls, and makes no call; "Unlock" opens the field and a demo key removes the locks and ticks the rows; the primary with only pane rows ticked reads "Show me where"; the walk runs the noted rows in plan order; the closing line's counts); `ChatCard.test.tsx` (at most one `.button-primary` and one `.guided-link` on the result card in every state; `.chat-row-link` count equals the unticked rows, plus one for "Unlock" while locks are drawn; no `input` inside `.chat-row-locked`; the critical icon on an urgent row); `copy.test.ts` (`RESULT`).
Harness: `chat-result-card`, `chat-result-card-free`, `chat-result-unlock-open`, `chat-result-unlocked`, `chat-result-untick`, `chat-result-leave-alone`, `chat-result-do-it-typed`, `chat-result-working` (volatile), `chat-result-done`, `chat-result-walk-share`, `chat-result-walk-show`, `chat-result-closing`, `chat-result-closing-nothing`, `chat-result-only-panes`, `chat-result-nothing` replace `chat-recipe-card`, `chat-recipe-later`, `chat-recipe-partial`, `chat-recipe-unlicensed`, `chat-batch-card`, `chat-lock-card`, `lock-licence-pasted`, `explain-free`, `chat-opening`, `chat-opening-since`, `chat-opening-brief`, `chat-opening-free`, `chat-opening-nothing`, `chat-do-them-all-list`, `chat-do-them-all-promoted`, `chat-do-them-all-reduced`, `chat-end` and `chat-end-brief`; `chat-recipe-stale` is renamed `chat-result-stale`; in `walkChatWebKit`, `chat-opening-webkit` is renamed `chat-result-card-webkit` and `chat-model-waiting-webkit` stays. Assertions on the result shots: exactly one `.button-primary` in `.chat`; `__talosDemoCalls` records `fix_preview_batch` with the ticked ids only on `chat-result-working`; no call on `chat-result-card`, `chat-result-leave-alone` or `chat-result-do-it-typed`.

### Security model

None. The batch carries rule ids only; the ticked set is re-validated by `fix_preview_batch`. The sentence under "The chat task" ("draws every batchable id as a row the person can untick") already describes the result card. A typed sentence never starts the batch: "do it for me" ticks and scrolls, and the macOS dialog still follows the person's tap on the card.

## 4. The chat around it

### Chips

`MAX_CHIPS` is 3 in `apps/desktop/src/chat/chips.ts`. `chipsFor` never offers `do_it_for_me`, `show_list` or `what_first` again; the three ids stay in `ChipId`, `LABELS` and `ALL_CHIPS` under a `TYPED_ONLY` set, so `chipFromText` still resolves their labels when typed. `ChipId` gains `your_week` (label `DAILY.week`, "Your week"; the controller case navigates to `{ name: "week", returnTo: HOME }`, zero calls) and `what_checked` (DESIGN-JOURNAL section 5, TASKS 39, not yet built). Until row 39 lands, the `what_checked` slot reads "Your week", and where "Your week" already sits the slot reads "Write this up". The table:

| context (`contextOf`) | chips |
|---|---|
| opening, something to fix | What is urgent? (only when a critical or high row exists) · What did you check? · Your week (two or more days of history) else Write this up |
| opening, nothing to fix | Check again · What did you check? · Your week else Write this up |
| result (a card resolved, the closing line) | What's next? (while a step is undone) · Check again · What did you check? |
| end (the closing line, nothing undone) | Check again · What did you check? · Write this up |
| offer (an app answer with a row or card) | Why? (AI usable and the card names one rule) · What's next? · What if I leave it? |
| later (a card declined) | Ask again tomorrow · What if I leave it? · What's next? |
| reminded | What if I leave it? · What's next? · Check again |
| what_if | Leave it alone · What's next? · Check again |
| watch (a look or act message) | Look into this · Watch closer · What's next? |
| round | Watch closer · What's next? · Check again |
| closer, list, scope | What's next? · Check again · What did you check? |
| nothing (no message yet, or only rows and notices) | Check again · What did you check? · Your week |
| composer disabled | the same rows without Why? |
| unlicensed | the same rows without Check again (a row may then hold two) |

The typed forms of the three retired chips keep working in `grammar.ts`: "show me the list" draws the rows as today (`show_list` stays an internal answer), "where do I start" answers the first undone step as a row, "do it for me" and "fix everything" tick every row of the result card and scroll to it (section 3); none of them presses the primary. Typed "check again" unlicensed answers the one refusal line of section 8.

### The opening

One app message (`label: "opening"`) with one meta line above the card: the since line (`CHAT.sinceLine`, "Since last time: {f} fixed, {n} new." with the singular forms) when the diff is non-empty, else the daily reading line (`DailyCard` `line` size, as DESIGN-DAILY section 3, with the word dropped above an urgent card); then the result card. No plan reading block, no since rows, no urgent paragraph outside the card. The reminder lead stays as a line above the card when a reminder is due, as today. With nothing to fix: the card reads "Nothing to fix. Your Mac: Good." with no rows and no primary, and the chips are the "opening, nothing to fix" row; with nothing readable, `END.unreadableAll` as the card's headline and the permission line under it when the plan holds the step.

### Typed turns

Unchanged: the guard, the chip-label match, the accept grammar, the later grammar, the journal forms, then the model with the existing intents and `validateChat`. A model turn's cards land as rows while the result card is idle (section 3). `relatedRuleIds` draw "Details: {headline}" rows as today. With no AI, section 1's refusal line.

### Files, tests, shots

Session B: `chat/{chips,grammar,controller,reduce,state}.ts`, `chips.test.ts` (every context yields at most three, never a retired chip, never Check again unlicensed, the `nothing` row, the `your_week` slot and its fallback, the opening's conditional first slot), `grammar.test.ts` (the three typed forms), `useChat.test.tsx` (the opening draws one meta line and the card and nothing else: the since line with a diff, the daily line without, the streak clause alone above an urgent card; `your_week` navigates to `week` with `returnTo` `home`; no `.guided-model` under the opening). Harness: `chat-chips-opening`, `chat-chips-end`, `chat-opening-since-line` are new; `chat-opening-reminder` stays and re-pins (the reminder lead above the result card). Security model: none.

## 5. The expert screens and Settings

### What the person sees

"Details" on the result card opens the Overview in the expert shell: the strip reads "Back" (aria "Back to Home"), the gear, no sidebar. The Overview keeps its score card, the daily card, "Next three fixes", the permission cards and its "All checks" button; the list and a finding open from it as today and Back returns one step. A "Details: {headline}" row in the chat opens the finding directly; Back returns to the chat with the transcript intact (the store keyed by `reportId`, unchanged). The Overview's "Rescan" toolbar action goes; a check starts from the chat only (the first-run button, the stopped and failed buttons, the "Check again" chip when licensed, the typed form). (Superseded by docs/DESIGN-HOME-V2.md "As built (2026-10-20, V1 pass)": the link reads "Full check-up" and every count is `tally.toFix.length`.)

The gear opens Settings, in this order:

1. **Your AI.** The switch, the provider name and pill, Change, Disconnect, the connection sentence (`CONNECT.disclaimer`, section 6 of DESIGN-ITERATION-5), the Claude sentence, and a disclosure "About you" holding the `ProfileForm` (role, technical level, the two booleans). The form's defaults stand for everyone who never opens it.
2. **Menu bar watch** (licensed only; unlicensed, the Licence section's one line names it). "Keep an eye on my Mac from the menu bar" (on writes the login item, off removes it), "How often" (15 minutes, an hour, 4 hours), "Tell me when something needs a look" (the notify switch, relabelled for the two grades; its description: "One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI."), the "What I watch" link, the not-antivirus sentence. The notification permission is asked where it is today: by the notify switch going on and by the licence turning on; the welcome's "Allow notifications" button was the third site and goes with the welcome.
3. **Licence.** Unchanged.
4. **Privacy.** "What I read" and "What I never read" (the two lists from `screens/Welcome.tsx`, moved to `app/labels.ts` as `PRIVACY_READS` and `PRIVACY_NEVER_READS`), the privacy sentence, the two permission rows (Full Disk Access, Automation) with their status and button, "Things you chose to leave" rows (each opening its finding), and the journal export of DESIGN-JOURNAL section 7 when it lands.
5. **Developer mode.** The switch, "Show the plan expanded in fix sheets", the home block (the plan as rows, the memory JSON with Reset, "Run the check-up now", "Skip the cooldown", "Plan JSON"), the provider info lines. "About you" leaves this section.
6. **About.** Unchanged.

Gone: the Check-up section (its three switches), the separate Permissions section, the separate "Things you chose to leave" section, the `settings_watch` landing's "Start when I log in" row. Today's order is Watch, Check-up, Accepted, Your AI, Permissions, Privacy, Licence, Developer, About.

### What the code does

- `App.tsx` (B): the expert branch drops the `Sidebar`; `ExpertTitlebar` draws `StripGear`; `RouteToolbar`'s Rescan action for `overview` and `findings` goes. `screenFor` loses `guided` and `chat` in P2.
- `screens/Overview.tsx` (A): unchanged inside; it never drew the Rescan itself.
- `screens/Settings.tsx`, `screens/YourAiSection.tsx`, `screens/WatchSection.tsx` (A): the order above; `AboutYouSection` becomes a `details.settings-disclosure` inside `YourAiSection`; `PermissionsSection` and `AcceptedSection` fold into the existing `PrivacySection` (built for the journal), with `PRIVACY_SETTINGS` gaining the `reads` and `neverReads` titles; `CheckUpSection` goes; `GuidedDevBlock` reads the `chat` phase's plan only once P2 lands; `WatchSection` loses the login switch, keeps its "What I watch" link, and calls `watch.setEnabled(next)` which, in `apps/desktop/src/watch/useWatch.ts` (A), calls `autostart_enable` after `watch_set_enabled(true)` and relies on Rust's existing removal on `false`. The `settings_watch` anchor stays (`watch-heading`).
- `app/labels.ts` and `guided/copy.ts` (A): `CHECKUP_SETTINGS` goes; `WATCH_SETTINGS.sentence`, `notify` and `notifyDescription` reworded (section 9); `PRIVACY_READS`, `PRIVACY_NEVER_READS`.

### Files, tests, shots

Session A: `screens/{Settings,YourAiSection,WatchSection,Overview}.tsx`, `screens/screens.test.ts`, `WatchSection.test.tsx`, `watch/useWatch.ts`, `app/labels.ts` (the settings regions), `qa/harness.ts` (the settings, overview and finding regions). Session B: `App.tsx` (the expert branch and `RouteToolbar`), `App.test.ts`.
Tests: `screens.test.ts`: the six sections in order, no `#checkup-heading`, the profile form inside Your AI, the permission rows inside Privacy, the accepted rows inside Privacy; `WatchSection.test.tsx`: the on switch records `watch_set_enabled(true)` then `autostart_enable`, off records `watch_set_enabled(false)` only, the notify switch is named "Tell me when something needs a look"; `App.test.ts`: Details, Overview, All checks, a finding, then Back three times lands on the chat with the transcript.
Harness: `settings-your-ai-about-you`, `settings-privacy` (re-pinned with the lists and the rows), `settings-watch` (re-pinned), `overview-from-details`, `finding-back-to-chat` replace `settings-checkup`, `settings-chat-home`, `overview-with-checkup-row`, `finding-back-from-overview`, `finding-back-from-chat`, `chat-from-sidebar`, `chat-strip` (re-pinned as `home-gear`). Every `overview-*`, `findings-*`, `finding-*`, `settings-*` shot re-baselines (no sidebar).
Security model: the `tauri-plugin-autostart` paragraph: "the agent is removed by `autostart_disable` or by `watch_set_enabled(false)`" gains "and written by the watch switch going on; there is no separate login setting".

## 6. The background job

### What the person sees

- Calm: nothing, ever.
- Something to look at: at most one notification in any 24 hours, "Talos Labs: Something to look at on your Mac. Open me when you have a minute." Tapping it opens the main window on the chat with one card:

> **A new program starts when you log in**
> Bad software often starts this way.
> [Show me]
> I know, leave it

  "Show me" opens the fishy flow on the noticed screen with `returnTo: home`; the link acknowledges the signal. The link is `FISHY.noticed.link`, reworded from "This is fine, I know it" because "fine" is on the never-word list (`copy.test.ts` checks `safe`, `secure`, `protected`, `clean`, `fine` on the DAILY strings today; the check extends to the FISHY and CHAT blocks).
- Act now: the notification as today ("A new program started running on its own. Open me to see what experts suggest."), and the chat's act card as today, headline "Act now: …", primary "See what to do".

The menu bar window:

> ◎ **Nothing changed**
> Checked 12 minutes ago
> [Check now]
> Open Talos Labs

> ⓘ **One thing to look at**
> A new program starts when you log in
> [Show me]
> Open Talos Labs

> ⛔ **Act now**
> A new program started running on its own
> [See what to do]
> Open Talos Labs

When the judge rated the shown rating, its one sentence is the line instead of the authored one (no badge), so the window keeps its AI at zero cost:

> ◎ **Nothing changed**
> The same programs start as yesterday and nothing new is listening.
> [Check now]
> Open Talos Labs

First run: the sentence "I'll check your settings on a timer and tell you when something changed." and "Check now". Paused: the status word "Paused until 15:30", "Checked 12 minutes ago", "Check now" (lifts the pause, as today). Look with no item: the `lookEmptyLine` count line and "Show me" (home or week, as today). While checking, the line reads "Checking now" with the static spinner. The licence rule is unchanged: no tray item and no window on an unlicensed Mac.

### What the code does

Rust (Session A):

- `apps/desktop/src-tauri/src/watch/notify.rs`: `pub const LOOK_BODY: &str = "Something to look at on your Mac. Open me when you have a minute.";` `pub enum Grade { Act, Look }`; `pub fn should_notify_look(last_look_at: Option<&str>, notify: bool, now_ms: i64) -> bool` (false when the switch is off or a look notification was sent within `DAY_MS`); `send_look(app)` sends `LOOK_BODY`, emits `watch:notified { signalId, grade: "look" }` and journals `NotificationShown { signal_id, fishy_kind, delivered, grade: Look }`. `send` (act) sets `grade: Act`; its doc comment ("the signal, the kind, never the body") gains "and the grade". `NotifiedPayload` gains `grade`.
- `apps/desktop/src-tauri/src/watch/baseline.rs`: `Baseline.look_notified_at: Option<String>` with `#[serde(default)]`, in `watch.json`.
- `apps/desktop/src-tauri/src/watch/cycle.rs` `conclude`: `Conclusion.notify: Option<Notify>` where `Notify = Act { signal, kind } | Look { signal, kind }`. Act as today. Look when the shown rating is `KeepAnEye`, `previous_rating` was `Calm`, the top item is neither gated nor snoozed, no act notification fires in the same conclusion, and `should_notify_look(baseline.look_notified_at, settings.notify, now_ms)`; then `baseline.look_notified_at = now_text`. The send site calls `notify::send` or `notify::send_look`. Hysteresis holds and a hold never notifies, as today.
- `apps/desktop/src-tauri/src/watch/mod.rs`: `OpenScreen` gains `Watch` ("watch"); the test pinning `OpenScreen::ALL.len()` moves from 7 to 8, and `WATCH_OPEN_SCREENS` in `packages/core/src/ports/watch-port.ts` (read by `journal/parse.ts` and `adapters/tauri-watch.ts`) gains `"watch"` in the same package. `tray.rs`: the notification tap handler opens `OpenScreen::Watch` instead of `Noticed`; the window's look and act primaries also send `watch`. `commands.rs` `watch_open_main` accepts it. `capabilities/watch.json` is unchanged (the same four commands).
- `apps/desktop/src-tauri/src/journal.rs` and `packages/core/src/journal/types.ts`: `notification_shown` gains `grade: "act" | "look"` (default `act` when absent). `NotificationShown` derives `deny_unknown_fields`, so the Rust field carries `#[serde(default)]` for the lines written before it existed. The word is added to the closed word list and the legend fixture.
- `apps/desktop/src-tauri/src/tray.rs` `rows_for`: first run `[58, 44, 32]` (today `[58, 32, 32]`); paused `[24, 20, 44, 32]`; calm `[24, 20, 44, 32]`, or `[24, 72, 44, 32]` with the judge's line; look and act with an item `[24, 40, 44, 32]`, or `[24, 72, 44, 32]` with the judge's line; look without an item `[24, 20, 44, 32]`. The judge row is 72 flat: the badge that made the Apple line 90 goes. `MAX_WINDOW_HEIGHT` becomes 240 (the tallest state is 228); the `tray.rs` test that pins it at 420 moves with it. `NextWire` (the `next` of `watch_set_profile`; there is no `watch_set_next`) and `WatchState.next` stay in the protocol and are no longer drawn; A may remove the push later.

Core and desktop:

- `packages/core/src/ports/watch-port.ts` (A): `WatchOpenScreen` gains `"watch"`; `WatchNotifiedPayload` (or the `watch:notified` listener in `adapters/tauri-watch.ts`) gains `grade`. `adapters/demo-watch.ts` (A): `watch=look` seeds a look item; `notify=look` records a look notification.
- `apps/desktop/src/watch/WatchWindow.tsx`, `height.ts`, `copy.ts` (A): the rows above; `AskField`, `CheckupRow`, the connect line, the unreadable row, `TopItem`'s why, more and source lines, the ask link go. The one line is `ReasonLine` (the judge's `reason`, drawn without its badge) when `judge.rating` is the shown rating, and never for Apple on calm, as `height.ts` `judgeRow` decides today; else `checkedLabel` (`relative-time.ts`) on calm and paused, the headline on look and act with an item, `lookEmptyLine` otherwise. `judgeRow` returns 72 or 0. The button is `WATCH.checkNow` on calm, paused and first run; `WATCH.showMe` on look; `WATCH.seeWhatToDo` on act; both open `watch`. `AI_BADGES_SHORT` goes with its one reader, the badge in `ReasonLine`.
- `App.tsx` (B, the `onWatchOpen` region; A sends the case): `screen === "watch"`: `router.root(HOME)` and bump `watchCardSeq`, handed to the chat through `ChatDraftContext` (`draft.ts` gains `watchCard: { seq }`). `onMainShown` counts `watch` as `home`.
- `apps/desktop/src/chat/useChat.ts` (B): on a new `watchCard.seq`, when the watch is active with an item, dispatch `watch_noticed` with the top item and the rating. `cardContent` for `watch` with an item (`cards.ts`, B) takes `rating`: act keeps `CHAT.actHeadline` and `WATCH.seeWhatToDo`; look uses the bare `FISHY.noticed.headline[kind]`, `WATCH.why[kind]` and `WATCH.showMe`. `CardSeed.rating?: Rating`. The act transition while the chat is on screen keeps appending the act card on its own; a look transition appends nothing on its own (the notification is the signal).

### Contracts

```rust
// apps/desktop/src-tauri/src/watch/notify.rs (A)
pub enum Grade { Act, Look }
pub const LOOK_BODY: &str;
pub fn should_notify_look(last_look_at: Option<&str>, notify: bool, now_ms: i64) -> bool;
pub fn send_look(app: &AppHandle, signal: SignalId, kind: FishyKind) -> bool;
// apps/desktop/src-tauri/src/watch/cycle.rs (A)
pub enum Notify { Act { signal: SignalId, kind: FishyKind }, Look { signal: SignalId, kind: FishyKind } }
// apps/desktop/src-tauri/src/watch/mod.rs (A)
OpenScreen::Watch  // "watch"
```

```ts
// packages/core/src/ports/watch-port.ts (A)
export type WatchOpenScreen = "home" | "noticed" | "settings_watch" | "chat" | "connect" | "coverage" | "week" | "watch";
// apps/desktop/src/chat/draft.ts (B)
export interface ChatDraftSlot { draft: ChatDraft | null; consume(seq): void; watchCard: { seq: number } }
// apps/desktop/src/chat/state.ts (B)
CardSeed.rating?: Rating
```

### Files, tests, shots

Session A: `src-tauri/src/watch/{notify,cycle,baseline,mod}.rs`, `tray.rs`, `commands.rs`, `journal.rs`, `packages/core/src/journal/{types,parse}.ts`, `fixtures/journal-legend.json`, `fixtures/watch-cases.json` (the look body pinned beside the act headlines), `packages/core/src/ports/watch-port.ts`, `adapters/{tauri-watch,demo-watch}.ts`, `watch/{WatchWindow,height,copy}.ts(x)` and their tests, `guided/copy.ts` (`WATCH.lookNotification`, the `WATCH` block), `app/demo-boot.ts` (the two params), `qa/harness.ts` (the watch region), `docs/SECURITY-MODEL.md` (the notification sentences, `watch.json`, `watch_open_main`), `docs/DESIGN-WATCH.md` section 5, `docs/DESIGN-WATCH-WINDOW.md`.
Session B: `App.tsx` (the `watch` case), `chat/{draft,useChat,cards,state}.ts`, `useChat.test.tsx`.
Tests: `notify.rs`: `should_notify_look` with a fake clock (true at 24 h and one ms, false under, false with the switch off); the look body has no `/` or `:`; `cycle.rs`: calm to look with an item notifies once and not on the next cycle, calm to look with no item never, look to look never, a gated top item never, act and look never in one conclusion, the hysteresis hold never; `watch_cases_contract.rs` pins the look body to `copy.ts`; `tray.rs`: `window_height` for every state, with and without the judge's line, at or under 240; `WatchWindow.test.tsx`: four rows per state, no field, no `.guided-model-badge`, no `[title]`, the judge's sentence as the line when it rated the shown rating; `height.test.ts` equals the Rust table; `useChat.test.tsx`: a `watch` open with a look item appends the look card with "Show me", with an act item the act card, with no item nothing; no call. `copy.test.ts`: the never-word check over FISHY and CHAT.
Harness: `watch-window-calm`, `-calm-reason`, `-look`, `-look-reason`, `-look-empty`, `-act`, `-act-reason`, `-first-run`, `-paused`, `-checking` (ten) replace the sixteen; `chat-watch-look-card`, `chat-watch-act-card` (from `watch_open=watch`). The harness asserts the content height at or under the Rust height and never a `watch_request_notify_permission` from a tick.

### Security model

"What the app never does", the watch bullet: "notifies only on a transition into "act now", once per item" becomes "notifies on a transition into "act now", once per item, and at most once in 24 hours on a transition into "something to look at" with an item, with a fixed body in both cases; never on calm". "Webview and CSP": the `tauri-plugin-notification` sentence "Rust sends the one act-now banner with the title "Talos Labs" and a fixed body" becomes "Rust sends two fixed-body banners, act now and something to look at"; `watch_open_main`'s screen list gains `watch`. Data at rest, `watch.json`: "the notification dates per signal id" gains "and the date of the last look notification". The security model has no journal row to edit for `notification_shown`; the grade is named in `notify.rs`'s doc comment and the core legend fixture.

## 7. What goes

Each row names what is deleted, the tests that go with it, the shots that go, and the shots that must be re-baselined because the thing changed under them. "Every shot" means the sidebar's removal re-baselines everything once; the column lists only the shots whose content changes beyond that.

| gone | files deleted | tests deleted | shots deleted | shots re-baselined |
|---|---|---|---|---|
| The guided welcome | `guided/GuidedWelcome.tsx`, `screens/Welcome.tsx`, `components/ProfileForm.tsx` moves to Settings (kept); the welcome drift moment in `qa/motion.ts` (`motion-welcome-drift`) and `END.allDoneLine` ("That's all for today.", DESIGN-PLAYFUL 3.12) retire with row 40 | `GuidedWelcome.test.tsx`, the `Welcome` cases in `screens.test.ts` | `guided-welcome`, `guided-welcome-free`, `guided-welcome-watch`, `welcome-no-sidebar`, `welcome-filled`, `welcome-single` | `home-first-run` (new) |
| The scanning screen | `screens/Scanning.tsx` (`PROMPTING_ROW_COPY` and `PREPARING_COPY` move into `CHAT`) | the `Scanning` cases in `screens.test.ts` | `guided-scanning`, `scanning-paced-2s`, `scanning-paced-5s`, `scanning-preparing`, `scanning-prompting`, `scanning-reduced-motion` | `home-progress`, `home-progress-prompting`, `home-progress-reduced` (new) |
| Since and plan | `guided/SinceScreen.tsx`, `guided/screens/PlanScreen.tsx` | `SinceScreen.test.tsx`, `PlanScreen.brief.test.tsx`, `PlanScreen.daily.test.tsx` | `guided-since`, `guided-plan`, `guided-plan-brief`, `guided-plan-brief-apple`, `guided-plan-brief-none`, `guided-plan-list`, `plan` | `chat-result-card` (new) |
| The step screens | `guided/screens/{BatchStep,FixStep,ShowStep,PermissionStep,PaywallStep,AcceptScreen,WhatWillRun,Guided}.tsx`, `guided/{StepLine,WatchStrip}.tsx`, `guided/primary.ts`, `guided/actions.ts` (all but `start`) | `BatchStep.test.tsx`, `FixStep.test.tsx`, `PermissionStep.test.ts`, `AcceptScreen.test.ts`, `StepLine.test.tsx`, `useGuided.steps.test.ts`, the step cases of `useGuided.test.ts` | `guided-batch-confirm`, `-batch-done`, `-batch-partial`, `-batch-step-line`, `-batch-working`, `-fix-done`, `-fix-failed`, `-fix-single`, `-fix-step-line`, `-fix-still-failing`, `-show`, `-show-passed`, `-show-stale`, `-show-step-line`, `-show-watching`, `-question-backup`, `-permission`, `-permission-reopen`, `-permission-watching`, `-ask-accept`, `-ask-accept-batch`, `-accept-flash`, `-later-notice`, `-dev-what-will-run`, `-explain`, `-explain-after-connect`, `-explain-not-connected`, `-reduced-motion` | the chat's card shots carry the same states (`chat-card-step-line`, `chat-show-card`, `chat-show-step-line`, `chat-activity-*`, `chat-accept*`): re-pinned |
| The paywall step and the lock card | `guided/screens/PaywallStep.tsx` (above), the `lock` kind stays in `ChatCard.kind` for one version and draws nothing; the `PAYWALL` copy block | | `guided-paywall`, `guided-paywall-pasted`, `guided-paywall-yearly`, `paywall-with-watch`, `chat-lock-card`, `lock-licence-pasted`, `explain-free` | `chat-result-card-free`, `chat-result-unlock-open`, `chat-result-unlocked` (new) |
| The end screen | `guided/EndScreen.tsx` with its `urgencyLine` helper (the closing line of section 3 has no urgency sentence) | `EndScreen.test.ts`, `EndScreen.brief.test.tsx` | `guided-end-*` (16), `guided-connect-from-end`, `chat-end`, `chat-end-brief` | `chat-result-closing`, `chat-result-closing-nothing` (new) |
| The sidebar and the mode links | `components/Sidebar.tsx`, `GuidedNavContext`, `NAV_LABELS`, `NAV_ROUTES`, `sidebarKeyFor`, the harness `nav()` | `Sidebar.test.ts`, the sidebar cases of `GuidedShell.test.tsx`, `shell.test.ts` and `App.test.ts` | `guided-sidebar-900`, `guided-strip-step-by-step`, `chat-from-sidebar`, `chat-step-by-step-round-trip`, `overview-with-checkup-row`, `chat-expert-connected`, `chat-expert-not-connected` | every shot (the sidebar is gone); `chat-strip` becomes `home-gear` |
| The chat-home decision | `scan/useAiLastAvailable.ts`, `aiAvailableRecently`, `memory.aiLastAvailable`, `settings.guided.*`, `ChatBridge.resumed` | its test, the `chatHome` cases of `useGuided.chat.test.ts` and `useChat.test.tsx`, `memory.test.ts` cases | `settings-chat-home`, `settings-checkup`, `chat-continue-opening` (the resumed opening) | `chat-opening-free` → `chat-result-card-free` |
| Settings sections | `CheckUpSection`, `PermissionsSection`, `AcceptedSection`, `AboutYouSection` (folded), `CHECKUP_SETTINGS` | the section cases of `screens.test.ts` | none (no shot is named for the accepted section) | every `settings-*` shot |
| The window's rows | `AskField`, `CheckupRow`, the connect line, the unreadable row, the ask link in `WatchWindow.tsx`; `AI_BADGES_SHORT` and the badge in `ReasonLine` | the row cases of `WatchWindow.test.tsx` | `watch-window-calm-apple`, `-calm-no-ai`, `-calm-not-connected`, `-calm-unreadable`, `-calm-no-report`, `-look-app`, `-closer-hour` | `watch-window-calm`, `-calm-reason`, `-look`, `-look-reason`, `-look-empty`, `-act`, `-act-reason`, `-first-run`, `-paused`; `-checking` (new) |
| The three chips | `do_it_for_me`, `show_list`, `what_first` leave `chipsFor`'s rows (the ids and labels stay for the typed forms). Since row 40 the "Do it for me" chip's job is the result card's primary, and its typed form ticks the rows | their `chips.test.ts` and `useChat.test.tsx` row cases | `chat-do-them-all-list`, `chat-do-them-all-promoted`, `chat-do-them-all-reduced`, `chat-check-again-free`, `chat-check-again-opening` | every `chat-*` shot (three chips, no sidebar); `chat-chips-opening`, `chat-chips-end`, `chat-check-again-typed-free` (new) |

Kept, re-baselined for the sidebar only: `guided-connect-*` (10 once `guided-connect-from-end` goes), `guided-fishy-*` (15), `guided-stopped` and `guided-failed` (renamed `home-stopped`, `home-failed`), `guided-wide` (renamed `home-wide`), `coverage-*`, `daily-*`, `fix-*`, `finding-*`, `findings-*`, `overview-*`, `permission-*`, `ai-*`, `chat-activity-*`, `chat-model-*`, `chat-accept*`, `chat-busy-*`, `chat-closer-*`, `chat-explain-*`, `chat-investigate-*`, `chat-later-*`, `chat-remind-*`, `chat-show-*`, `chat-still-waiting*`, `chat-watch-*`, `chat-whatif*`, `chat-writeup*`, `chat-apple-derived-row`, `chat-card-step-line`, `chat-comma`, `chat-composer-near-limit`, `chat-details-round-trip`, `chat-dev-calls`, `chat-divider`, `chat-dropped-reply`, `chat-failed-then-next`, `chat-greeting`, `chat-guard`, `chat-new-pill`, `chat-opening-reminder`, `chat-reduced-motion`, `chat-stopped`, `chat-whats-next-after-batch`, `chat-wide`, `chat-recipe-stale` (renamed `chat-result-stale`), the twenty singles. The count, from the 300 names in `qa/harness.ts` on 2026-10-18: about 115 names go (six of them renamed), about 40 come, about 185 re-baseline. `qa/motion.ts` loses the welcome drift and keeps the done disc, re-targeted to the result card's done row (`chat-result-done` draws the same `.guided-status-disc` with `disc-in`); `walkChatWebKit` in `qa/harness.ts` (driven by `qa/webkit.ts`) keeps `chat-model-waiting-webkit` and renames `chat-opening-webkit` to `chat-result-card-webkit`.

Kept in the tree, edited only where named: `guided/{runFix,runBatch,runShow}.ts` (no change), `guided/runPermission.ts` (the continue kind in P0, the `observePermission` guard in P2), `guided/core.ts` (`appendSteps`, `finalPlan`, `writeMemory`; `setActive` lives in `chat-bridge.ts`), `guided/effects.ts` (the report-change rebuild and the permission mirror stay; the `welcome` branches become `first_run` in P0; the step-phase branches go in P2), `guided/{ConnectScreen,FishyFlow}.tsx` and `guided/fishy/**` (they draw with `StepFrame`, which stays for them), `guided/StepFrame.tsx` (used by Connect and the fishy screens; `CoverageScreen` draws its own frame), `packages/core/src/guided/plan.ts` (the plan is still the pure function behind the card; the `paywall` step stays in the plan and is drawn as the lock rows; its snooze clause goes in P2 with `paywallSnoozedUntil`).

## 8. The free version and the licence

In one sentence each, where it is true:

- **Fixes.** Rewritten on 2026-10-20 to `docs/DESIGN-TIERS.md`: free names every critical item and shows where to fix it; no fix runs in the app without a licence. The other items to fix are one line under the rows, "7 more things to fix in the full version." with "Unlock" (the dev machine's count). There is no frozen free set: every rebuild reads the live licence, so a critical item that starts failing mid-check-up is drawn at once.
- **Check again.** Unlicensed, the chip is not offered (section 4), so no row sells. Typed, "check again" answers the one line `ACTIVITY.refuse.full_version_recheck` "Checking again is in the full version." with the link "Unlock" that opens Settings on Licence. The check on every open stays free, and so do the "Check again" and "Try again" buttons of the stopped and failed lines (section 1): they complete the free check, not repeat it. The Overview's Rescan is gone, so no expert screen offers the paid thing for free. The tree does not gate the chat's `rescan()` today (`controller.ts` `rescan` calls `bridge.rescan()` with no licence read); this document applies the owner's decision of 2026-10-17 (TASKS 14), confirmed on 2026-10-18, and `rescan()` gains the gate read. The "Check again" link on a stale show card (`FIX.checkAgain`, one free re-read of the watched sections) stays free: it is part of the fix.
- **The watch.** The closing line's second sentence is `WATCH_ON.nextTime` "I'll keep checking from the menu bar." only when the watch is active; unlicensed it is `END.nextTime` "I'll check again next time you open me." The Licence section keeps `FREE_LINE` and `PAID_LINE`; the tray item exists only when licensed.
- **AI.** Rewritten on 2026-10-20: Apple Intelligence on this Mac is free; ChatGPT and Claude need a licence (`docs/DESIGN-TIERS.md` F4). A stored ChatGPT or Claude choice is kept and used again once a licence is pasted.

`Gate` (`apps/desktop/src/app/gate.ts`) is now `licensed`, `has`, `hidden`, `isHidden` and `watchLocked` (`docs/DESIGN-TIERS.md` section 2.2). The chat's `lockedFor(plan, gate)` returns `plan.hidden`, the validator's `locked` list. The `PAYWALL` copy block goes whole: its two readers (`PaywallStep.tsx` and the lock card in `cards.ts`) go, and the unlock disclosure is the licence field with its own "Buy a licence" link.

## 9. Copy

Every string lives in `apps/desktop/src/guided/copy.ts` or `apps/desktop/src/app/labels.ts` under the banned list of `copy.test.ts` (`finding`, `findings`, `severity`, `CIS`, `rule`, `rules`, `policy`, `configuration`, `SSH`, `launchd`, `plist`, `daemon`, `sudo`, `Terminal`, `TCC`, `stealth`, `sysadminctl`, `command`, `points`). Scores are from the fixed counter (`syllablesPerWord` of `copy.test.ts`, product labels stripped), re-run on 2026-10-18 over every string below with a `tsx` script holding a copy of the function and importing `PRODUCT_LABELS` from `packages/core/src/guided/words.ts`; the build re-runs them in `copy.test.ts`. Primaries are at or under 28 characters; chips at or under 25; meta lines, status words, one-word labels and lines with a number are exempt as today. The two sentences the counter put at 2.00 are reworded here; the three one-word labels at 2.00 are exempt.

| key | string | chars | counter | note |
|---|---|---|---|---|
| `FIRST_RUN.body` | I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac. | 84 | 1.31 | `WELCOME.body` renamed; `WELCOME.title`, `start`, `what`, `back`, `reads`, `neverReads`, `allowNotifications` go |
| `FIRST_RUN.button` | Check my Mac | 12 | 1.00 | `READY.button`; `READY` goes |
| `STOPPED.title` | I stopped before the end. | 25 | 1.40 | was "I stopped before finishing." (2.00); drawn by `ChatStart` |
| `STOPPED.button` | Check again | 11 | 1.50 | free on the stopped line |
| `FAILED.title`, `body`, `button` | unchanged | 27, 64, 9 | 1.50, 1.36, 1.50 | drawn by `ChatStart` |
| `CHAT.progress` | Checking your Mac. {n} of {m} areas. | | 1.40, exempt (meta, numbers) | |
| `CHAT.progressPreparing` | Nearly done. | 12 | 1.50 | was `PREPARING_COPY` "Preparing your report" (2.00) |
| `CHAT.progressPrompting` | macOS is asking whether Talos Labs may read your login items | 60 | 1.55 | `PROMPTING_ROW_COPY` moved, unchanged |
| `CHAT.placeholderNoAi` | Ask what is urgent, or what I checked. | 38 | 1.25 | |
| `CHAT.noAi` | I can answer that once your AI is connected. | 44 | 1.33 | one link, `connectLink` |
| `CHAT.connectLine` | Connect your AI to ask me things from here. | 43 | 1.11 | `WATCH_WINDOW.connectLine` moved; the window no longer draws it |
| `CHAT.connectLink` | Connect my AI | 13 | 1.33 | `WATCH_WINDOW.connectLink` moved |
| `CHAT.sinceLine` | Since last time: {f} fixed, {n} new. | | 1.20, exempt (meta, numbers) | singular forms by the `{n} === 1` rule; a zero part is omitted |
| `PERMISSION.line` | I couldn't check your web browser. macOS needs one switch flipped. | 66 | 1.27 | `PERMISSION.title`, `body`, `notNow` go; `button`, `opened`, `where`, `granted`, `nearly`, `reopenBody`, `reopen` stay |
| `RESULT.title` | {n} things to fix. Your Mac: {grade}. | | 1.00 with Poor, At risk and Fair | `GRADE_LABELS` |
| `RESULT.titleOne` | 1 thing to fix. Your Mac: {grade}. | | 1.00 | |
| `RESULT.titleNone` | Nothing to fix. Your Mac: {grade}. | 31 | 1.17 | no rows, no primary |
| `RESULT.titleUnscored` | {n} things to fix. | | 1.00 | `score.value` null |
| `RESULT.urgent`, `urgentOne` | One of these is urgent. / This one is urgent. | 23, 19 | 1.20, 1.25 | `PLAN.urgent` and `PLAN.urgentOne` moved; `PLAN` goes |
| `RESULT.noteShow` | I'll show you where | 19 | 1.00 | the pane row's trailing note |
| `RESULT.notePassword` | needs a password | 16 | 1.33 | the passphrase row's note |
| `RESULT.noteChoice` | needs a choice | 14 | 1.00 | the choice row's note |
| `RESULT.password` | macOS asks for your password once. I never see it. | 50 | 1.30 | the one-sentence `BATCH.password` P9 owed, keeping the "I never see it" promise; `BATCH.password` becomes this string everywhere |
| `RESULT.unlock` | Unlock | 6 | 2.00, exempt (one-word label) | `NEXT.unlock` |
| `RESULT.closing` | {f} fixed, {o} still open. | | 1.67, exempt (numbers) | then `END.nextTime` or `WATCH_ON.nextTime` |
| `RESULT.closingAll` | All done. Nothing left to fix. | 30 | 1.17 | |
| `RESULT.closingNone` | Nothing fixed, {o} still open. | | 1.75, exempt (numbers) | |
| `CHAT.moreLocked`, `moreLockedOne` | {n} more things to fix in the full version. / 1 more thing to fix in the full version. | | 1.11, exempt (numbers) | the unlock line, reworded on 2026-10-20 (`docs/DESIGN-TIERS.md` 1.11) |
| `LicenceField` buy link | Buy a licence | 13 | 1.33 | the field's own link, unchanged; `PAYWALL` goes |
| `BATCH.button` | Fix these for me | 16 | 1.00 | the result card's primary |
| `SHOW.button` | Show me where | 13 | 1.00 | the primary when only pane rows are ticked |
| `END.details` | Details | 7 | 2.00, exempt (one-word label) | the card's one link; superseded on the result card by `END.fullCheckUp` "Full check-up" (DESIGN-HOME-V2, V1 pass) |
| `CHAT.chips.leaveAlone` | Leave it alone | 14 | 1.33 | the per-row link and the accept card's primary |
| `CHAT.acceptBody` | I can stop asking. Your Mac stays at risk until it's done. | 58 | 1.17 | the accept card the row link lands, unchanged |
| `ACCEPT.primary` | No, keep asking | 15 | 1.33 | the accept card's link, unchanged |
| `CHAT.chips.checkAgain` | Check again | 11 | 1.50 | not offered unlicensed |
| `DAILY.week` | Your week | 9 | 1.00 | the `your_week` chip's label, unchanged |
| `BACK_LABELS.home` | Home | 4 | 1.00 | `labels.ts` |
| `STRIP.settings` | Settings | 8 | 2.00, exempt (one-word label) | the gear's `aria-label` and `title`, `labels.ts` |
| `WATCH.lookNotification` | Something to look at on your Mac. Open me when you have a minute. | 65 | 1.29 | Rust `LOOK_BODY`, pinned through `watch-cases.json` |
| `WATCH_SETTINGS.sentence` | It starts when you log in. With this off, I only check when you open me. | 72 | 1.13 | replaces the login switch's description |
| `WATCH_SETTINGS.notify` | Tell me when something needs a look | 35 | 1.29 | was "Tell me when something needs doing now" (1.29); the switch covers both grades |
| `WATCH_SETTINGS.notifyDescription` | One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI. | 132 | 1.27 | |
| `FISHY.noticed.link` | I know, leave it | 16 | 1.00 | was "This is fine, I know it"; "fine" is a never-word |
| `PRIVACY_SETTINGS.reads` | What I read | 11 | 1.00 | `labels.ts` |
| `PRIVACY_SETTINGS.neverReads` | What I never read | 17 | 1.25 | |
| `YOUR_AI.aboutYou` | About you | 9 | 1.50 | the disclosure's summary |

Gone from `copy.ts`: `PLAN` (whole; `urgent` and `urgentOne` move to `RESULT`), `SINCE`, `LATER_FLASH`, `QUESTION.flash`, `PAYWALL` (whole), `END.allDone`, `allDoneLine`, `partial`, `nothingToday`, `nothingLeft`, `waiting`, `locked`, `leftAlone`, `technical`, `next`, `biggestRisk`, `explained`, `explainedSub`, `NEXT` (all but `unlock`), `CHAT.stepByStep`, `CHAT.list`, `ACCEPT.title`, `titleMany`, `body`, `bodyMany`, `linkMany`, `flash`, `flashMany`, `WATCH.startAtLogin`, `WATCH_SETTINGS.startAtLogin`, `startAtLoginDescription`, `WELCOME` (whole, `body` renamed), `READY`, `SCANNING_TITLE`. Kept on purpose: `ACCEPT.primary` (the chat accept card's link) and `ACCEPT.link` (the finding's Details page), `CHAT.acceptBody` and `CHAT.accepted`, `CHAT.chips.doItForMe`, `showList` and `whatFirst` (typed-only labels, section 4), `RECIPE.then` (the mid-chat recipe card). `copy.test.ts` loses the paywall and welcome body cases and the eleven-primary count (the ten fishy primaries stay), and gains `RESULT`, `FIRST_RUN`, the new `CHAT` and `PERMISSION` strings, the look body pinned to the fixture, and the never-word check over the FISHY and CHAT blocks.

## 10. Shared contracts

| contract | owner | consumers |
|---|---|---|
| `Route` with `home`, `HOME`, `BACK_LABELS.home`; `guided` and `chat` as aliases of `home` until P2 | B | every screen, `App.tsx`, the harness `back()`; A's `WeekScreen.tsx`, `useFishy.test.ts`, `useAiConnect.test.ts` until P5 |
| `GuidedPhase` (`first_run` added in P0, five kinds after P2), `GuidedController { phase, start, chat }` (P2), `ChatBridge` minus `resumed`, `stepByStep`, `leaveChat`, `toChat`, `snoozePaywall` (P2), plus `markPermissionAsked`, `reopen` (P0) | B | `App.tsx`, `Home.tsx`, `ChatScreen`, `useChat`, A's `GuidedDevBlock` in `Settings.tsx` until P2 |
| `GuidedShell` `gear` prop, `StripGear` | B | `App.tsx` both shells |
| `AppSettings` without `guided` (P0, region-local), `WatchSettings` without `startAtLogin` (P5) | B then A | `Settings.tsx`, `WatchSection.tsx`, `useWatch.ts`, `watch-controller.ts`, `WatchWindow.tsx`, `App.tsx` |
| `ChatCard.kind` `result`; `RecipeCardState.tickedLater`; `resultSeed`; `CardContent.rows`; `ChatState.walkFilter`; `scheduleWalk(filter)`; the result DOM | B | `ChatCard.tsx`, `controller.ts`, `walk.ts`, the harness `assertChatScreen` |
| `WayOut.action`, `notice_replaced`, `ChatHandlers.permission` and `reopen`, `ChatNotice` `onAction` | B | the permission line, `ChatNotice.tsx`, `ChatScreen.tsx` |
| `MAX_CHIPS` 3, `TYPED_ONLY`, `ChipId` plus `your_week` and `what_checked`, the chip table with the `nothing` row and the unlicensed rule | B | `chips.ts`, `controller.ts`, `grammar.ts`, the harness chip counts |
| `RESULT`, `FIRST_RUN`, `PERMISSION.line`, the `CHAT` additions, `FISHY.noticed.link`, `STOPPED.title` | B | `copy.test.ts`, `cards.ts` (the look card's link) |
| `OpenScreen::Watch` (`ALL.len()` 8), `WatchOpenScreen` `"watch"`, `WATCH_OPEN_SCREENS`, `watch:notified { signalId, grade }` | A | `tauri-watch.ts`, `demo-watch.ts`, `journal/parse.ts`, `App.tsx` `onWatchOpen` (B's region, A sends the case) |
| `notify::Grade`, `LOOK_BODY`, `should_notify_look`, `Conclusion.notify: Option<Notify>`, `Baseline.look_notified_at` | A | `cycle.rs` tests, `watch_cases_contract.rs`, `copy.ts` `WATCH.lookNotification` |
| `notification_shown.grade` with `#[serde(default)]` | A | `journal.rs`, `packages/core/src/journal/**`, the legend |
| `ChatDraftSlot.watchCard`, `CardSeed.rating` | B | `useChat.ts`, `cards.ts`, `App.tsx` |
| `rows_for` four-row table with the 72 judge row, `MAX_WINDOW_HEIGHT` 240, `watch/height.ts` `judgeRow` | A | the harness watch shots, the `tray.rs` height tests |
| `WatchSection` on-switch writes the login item through `useWatch.setEnabled`; `WATCH_SETTINGS.notify` relabelled | A | `Settings.tsx`, `WatchSection.test.tsx` |
| `PRIVACY_READS`, `PRIVACY_NEVER_READS`, the existing `PrivacySection` holding the permission and accepted rows | A | `Settings.tsx`, `screens.test.ts` |

## 11. Build order

Each package leaves `pnpm typecheck`, the desktop and core tests, `cargo test` and the harness green; the harness runs against a static demo build while the other session edits. "Green" allows unreachable files until P2 deletes them.

1. **P0, the home for everyone (B).** `home` route with `guided` and `chat` kept as aliases; `first_run` added to `GuidedPhase`, the three guided types otherwise whole; `landed()` always chat; `Home.tsx`, `ChatStart.tsx`, `ChatProgress.tsx` (with `PROMPTING_ROW_COPY` and `PREPARING_COPY` moved into `CHAT`); the sidebar removed from both shells; the gear; the Overview's Rescan removed; `settings.guided` removed (region-local in `settings/index.ts`, `index.test.ts` and `Settings.tsx`, list sent to A first; `watch.startAtLogin` stays until P5); `Scanning.tsx` and `Welcome.tsx` deleted with their `screens.test.ts` cases in the same commit (region-local in `screens/`, same); `useAiLastAvailable` removed (the memory field stays parsed until P2); the continue kind `home` (`runPermission.ts`, `demo-boot.ts`, the harness); the no-AI composer and refusal; the connect line; the permission line. Harness: the home shots, `nav()` removed, every walk re-baselined once. The walk-through screens still compile and are unreachable. Depends on nothing. The largest package; it may land as two commits (shell and routes; then the lines) as long as each is green.
2. **P1, the result card (B).** `result` kind, `resultSeed`, the one list with its notes, the lock rows and unlock disclosure, the per-row link landing the accept card, the primary's two labels, the walk from the card with `walkFilter`, the typed "do it for me" ticking and scrolling, the closing line, `MAX_CHIPS` 3, `TYPED_ONLY`, `your_week` and the chip table, `openingStep` removed, the one meta line, the plan reading block removed from the opening, the end reading call removed, the third-Later ask removed, `rescan()` gated. Depends on P0.
3. **P2, the deletions (B, with A's one commit for `screens/**` and the Settings sections).** Section 7's table: the step screens, the welcome, since, plan, end, paywall, `actions.ts` and `primary.ts`, the tests and shots named there; then, with the readers gone, `GuidedPhase`, `StepState`, `GuidedController` and `ChatBridge` shrunk to section 1's contracts, the `guided` and `chat` route aliases deleted with B's readers, `paywallSnoozedUntil` and `aiLastAvailable` dropped from `GuidedMemory` together with `plan.ts`'s snooze clause and the core memory tests. A's three route readers (`WeekScreen.tsx`, `useFishy.test.ts`, `useAiConnect.test.ts`) switch their literal to `HOME` in A's commit here or in P5, whichever lands first; the aliases stay until they have. A deletes `CheckUpSection`, `PermissionsSection`, `AcceptedSection` and `AboutYouSection` as part of P5 if P5 lands first; otherwise B leaves them compiled and A takes them in P5. Depends on P1 (the closing line replaces the end screen).
4. **P3, the notification grades (A).** `notify.rs`, `baseline.rs`, `cycle.rs`, `mod.rs` (`OpenScreen::Watch`, the `ALL.len()` pin), `tray.rs` tap handler, `commands.rs`, `journal.rs` (`grade` with `#[serde(default)]`) and the core journal types, `watch-port.ts` (`WATCH_OPEN_SCREENS`), `tauri-watch.ts`, `demo-watch.ts`, `copy.ts` `WATCH.lookNotification` and `FISHY.noticed.link`, `watch-cases.json`, SECURITY-MODEL, DESIGN-WATCH section 5. Then B's half in the same day: the `watch` case in `App.tsx`, `ChatDraftSlot.watchCard`, the look card in `cards.ts`, `useChat.ts`. Depends on nothing on the Rust side; the chat half depends on P0.
5. **P4, the window (A).** `WatchWindow.tsx`, `height.ts`, `watch/copy.ts`, `tray.rs` `rows_for`, the cap and its 420 pin, `AI_BADGES_SHORT` deleted, the window tests and the ten watch shots, DESIGN-WATCH-WINDOW. Depends on P3 (the primaries send `watch`).
6. **P5, Settings (A).** The six sections, Your AI with About you, Privacy with the lists, the permission rows and the accepted rows, the watch switch writing the login item, the notify switch relabelled, `WatchSettings.startAtLogin` removed with its readers (`useWatch.ts`, `watch-controller.ts`, `WatchSection.tsx`, `WatchWindow.tsx`, their tests, `settings/index.ts`), `labels.ts`, `screens.test.ts`, the settings shots. Depends on P0 (no `guided` settings) and can run in parallel with P1 to P4.

`docs/TASKS.md` row 40 and `docs/QA-REPORT.md` are appended per package. `readme.md` "The check-up" and "Your AI" paragraphs are rewritten by B after P2; "In-app fixes" and the menu bar paragraph by A after P4.

## 12. File ownership (the two sessions)

The split of `docs/DESIGN-ITERATION-5.md` section 11 and `docs/DESIGN-JOURNAL.md` section 11 holds. For this work:

Session B, the chat side: `apps/desktop/src/chat/**`, `guided/{state,useGuided,landing,chat-bridge,core,effects,continue,runPermission,GuidedShell,copy}.ts(x)` and `copy.test.ts`, `guided/screens/Home.tsx`, every file section 7 deletes under `guided/` and `components/Sidebar.tsx`, `components/StripGear.tsx`, `app/router.ts`, `app/labels.ts` (`BACK_LABELS`, `STRIP`, the `NAV_*` removal), `scan/useAiLastAvailable.ts`, `styles/*.css`, `packages/core/src/chat/transcript.ts` (the one kind row), `packages/core/src/guided/memory.ts` (the two fields), `App.tsx` (the shell, route, sidebar, welcome, `RouteToolbar` and `onWatchOpen` `watch` regions), `App.test.ts`, `qa/harness.ts` (the guided, chat, shell and permission regions), `qa/motion.ts`, `qa/webkit.ts`, `docs/DESIGN-CHAT.md`, `docs/DESIGN-CHAT-UI.md`, `docs/DESIGN-V03.md` section 1, `docs/SECURITY-MODEL.md` Data at rest rows for Settings and Guided memory.

Session A, the watch side: `apps/desktop/src-tauri/**`, `packages/core/src/ports/watch-port.ts`, `packages/core/src/journal/**` and the two journal fixtures, `fixtures/watch-cases.json`, `adapters/{tauri-watch,demo-watch}.ts`, `watch/**`, `screens/**` (Settings and its sections, Overview, Findings, FindingDetail; the two deletions P0 makes there are B's region-local edits by this agreement), `app/labels.ts` (the settings regions), `settings/index.ts` (after P0), `app/demo-boot.ts` (the watch params), `qa/harness.ts` (the watch, settings, overview and finding regions), `docs/DESIGN-WATCH.md`, `docs/DESIGN-WATCH-WINDOW.md`, `docs/DESIGN-JOURNAL.md`, `docs/SECURITY-MODEL.md` (the notification sentences, `watch.json`, `watch_open_main`, the autostart paragraph).

Shared, region-local, the file list sent to the other session first, `git status` before touching, commit by path, never `git add -A`, never checkout, reset or stash: `App.tsx`, `app/labels.ts`, `settings/index.ts`, `guided/copy.ts` (A: the `WATCH` block only), `app/demo-boot.ts`, `qa/harness.ts`, `docs/SECURITY-MODEL.md`, `docs/TASKS.md`, `docs/QA-REPORT.md`, `readme.md`. Neither session edits `apps/desktop/src-tauri/src/watch/cycle.rs` while the other has an uncommitted change in it; A owns it and lands P3 in one commit.

The A-owned lines B's packages touch, each a region-local edit under the message-first rule: B names the file and the lines to A in a message before the edit, waits for A's answer, and commits by path. P0: `screens/Settings.tsx` (`CheckUpSection`'s three switches, replaced with nothing; `GuidedDevBlock` untouched until P2), `screens/screens.test.ts` (the `Scanning` and `Welcome` cases), `app/demo-boot.ts` and `demo-boot.test.ts` (the continue kind and the memory fixture). P2: `screens/Settings.tsx` (`GuidedDevBlock`'s phase kinds, if A's P5 has not landed), `packages/core/src/guided/plan.ts` (the `paywall` step's snooze clause; the file is unassigned by the iteration 5 and journal splits, and this document gives it to B for that clause only). Not touched by B, because the aliases and the kept fields carry them until A's packages: `daily/WeekScreen.tsx` and its test, `guided/fishy/useFishy.test.ts`, `scan/useAiConnect.test.ts` (the route literal, P5), `watch/useWatch.ts`, `watch/watch-controller.ts`, `screens/WatchSection.tsx`, `watch/WatchWindow.tsx` and their tests (`startAtLogin`, P5).

## 13. Security-model lines that change

All wording; no boundary moves. Each is a region-local edit in the session named.

1. "What the app never does", the menu bar watch bullet (A): the clause "and notifies only on a transition into "act now", once per item" becomes "and notifies on a transition into "act now", once per item, and at most once in 24 hours on a transition into "something to look at" with an item, with a fixed body in both cases; never on calm".
2. "Webview and CSP", the four plugins paragraph (A): "`tauri-plugin-notification` (Rust sends the one act-now banner with the title "Talos Labs" and a fixed body …)" becomes "(Rust sends two fixed-body banners with the title "Talos Labs", act now and something to look at …)". The same paragraph's `tauri-plugin-autostart` sentence gains "written when the watch switch goes on; there is no separate login setting".
3. "Webview and CSP", the `watch_open_main` sentence (A): the screen list reads "one of `home`, `noticed`, `settings_watch`, `chat`, `connect`, `coverage`" today and already lacks `week`; it gains `week` and `watch`.
4. Data at rest, `watch.json` (A): "the gate, snooze and notification dates per signal id" gains ", the date of the last look notification".
5. Data at rest, `Settings` (B): "the onboarded flag, the two check-up switches, the relaunch continuation (`talos.continue`, a kind only), and the four watch keys `watch.enabled`, `watch.startAtLogin`, `watch.everyMinutes`, `watch.notify`" becomes "the onboarded flag, the relaunch continuation (`talos.continue`, the kind `home`), and the three watch keys `watch.enabled`, `watch.everyMinutes`, `watch.notify`".
6. Data at rest, `Guided memory` (B): "the paywall and permission snooze dates" becomes "the permission snooze date".
7. Boundary 4, "The free set is a product gate" (B): "The guided plan freezes `freeFixes` when the check-up lands" becomes "The result card's plan freezes `freeFixes` when the check-up lands"; the rest of the paragraph holds.
8. Boundary 3, "The checkup task" (B): "The webview starts at most four checkup calls per landed plan on its own (the plan reading, the day's paragraph, the end reading and one refresh of it)" becomes "at most two (the plan reading, for its step lines, and the day's paragraph)".

The security model has no journal row for `notification_shown`; the sentence "the signal, the kind, never the body" is a doc comment in `notify.rs` and gains "and the grade" there (section 6). Nothing is added to the command list, the capabilities, the network table or the allow-lists.

## 14. Open questions for the owner

None open. The four questions of the first draft were answered by the owner on 2026-10-18 and are folded into the decisions above: the sentence over the first button stays; the plan reading and the end reading leave the chat, the plan call stays for the step lines, the daily paragraph stays on "Your week" and the Overview; the login item follows the watch switch; "Check again" in the chat is paid and the check on every open is free. The coordinator settled the rest the same day: the sidebar goes; the menu bar window keeps the judge's one sentence as its line; the look notification's wording and cadence stay as written (its reading by a non-technical person is in section 15).

## 15. What only a real Mac can verify

- The look notification under Terminal's name on `pnpm desktop` and under the app's on a signed build; the tap landing on the chat with the look card; whether macOS groups it with an act banner sent the same day. The body ("Something to look at on your Mac. Open me when you have a minute.") and "once a day" read by a non-technical person, which no one has done yet.
- One administrator dialog for a result card with every batchable row ticked (16 on a fully failing Mac) and the walk through the noted rows after it; the "your password" row's timing against the dialog.
- The Full Disk Access line: the pane, "Quit and reopen", the relaunch with `talos.continue` kind `home`, the check on reopen and the result card with the browser rows read; the "Talos Labs" row on a bundled build only.
- The window at the four-row heights under a menu bar on a 13-inch display, light and dark, the button's focus on show under `Accessory`.
- The gear's hit target beside the traffic lights at (18, 18) and the strip's drag region at 900 and 1512 px; the gear under `window-inactive`.
- VoiceOver reading the result card: the checkbox rows with their trailing notes, the lock rows as plain text with the lock named, the per-row "Leave it alone", the unlock disclosure, and the one status element announcing the card's headline once.
- The menu bar window's one line when it is the judge's sentence: two lines of text at 320 px, light and dark, and the 72 px row against the real sentence lengths the judge returns.
- The LaunchAgent written by the watch switch on a signed build: the "Allow in the Background" row, and rule 023 listing it as "Talos Labs" as today.
- A Claude turn from the new home: the first second (bubble, caret, "Writing") with the result card above it, and whether the card's rows stay still while the reply streams.
