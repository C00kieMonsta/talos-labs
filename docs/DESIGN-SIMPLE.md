# Talos Labs simplification design: one button and a chat

The app today has two shells, a sidebar with five rows, a guided walk-through of up to nineteen screen kinds, a chat home that only some people see, a paywall screen, a welcome form and a menu bar window with nine rows. Users told the owner it is too complicated. This document cuts it to what they asked for: one home for everyone, one button that checks the Mac, one card with a tick list of what to do, one primary that does the ticked things, a chat around it, and a background watch that sends a light notification when something needs a look. The expert screens survive behind one "Details" link. Settings survive behind one gear.

The owner's words, verbatim (2026-10-18): "i receied a lot of feedback from users saying that it was too complicated, we need to simplify the UI/UX, users expect 1 button and a chat, where the first thing it does it, diagnosis the computer for threats, then select the actions to take like litereally multi select and that's it. then you have a background jobs tha runs in the back and checks regularly for threats and sends light notificatoins depending on the threat." This is TASKS row 40.

Nothing in `docs/SECURITY-MODEL.md` moves. Code collects and judges. The model names ids only. Every Mac-changing action is behind the person's tap and macOS's own dialog. The batch engine (`apps/desktop/src-tauri/src/fix/batch.rs`) runs several catalogue entries behind one tap and one dialog, and an item that needs a choice, a passphrase or a System Settings pane is never in a batch. The lines of the security model that change in wording are listed in section 13; none of them loosens a boundary. The owner's licence decisions of 2026-10-17 stand: AI is free once connected; the licence buys fixes beyond the free three, Check again and the menu bar watch.

This document extends `docs/DESIGN-CHAT.md`, `docs/DESIGN-CHAT-UI.md`, `docs/DESIGN-ITERATION-5.md` (sections 2, 7 and 8), `docs/DESIGN-WATCH.md` (section 5) and `docs/DESIGN-WATCH-WINDOW.md`, and retires most of `docs/DESIGN-V03.md` section 1. Where a built thing is deleted, the deletion is listed in section 7 with its tests and shots. Facts about the tree were checked on 2026-10-18 against the files named below, on the uncommitted checkout of both sessions. Line numbers are not quoted, because both sessions are editing.

## State of the tree this document starts from

- The chat home is built (TASKS 12 and 20): `apps/desktop/src/chat/**`, the `chat` phase of `apps/desktop/src/guided/state.ts`, `ChatBridge` in `apps/desktop/src/guided/chat-bridge.ts`, the transcript store, the recipe card (`ChatCard.tsx` with `data-recipe`, `packages/core/src/chat/recipe.ts`), the walk (`chat/walk.ts`, `controller.ts` `startWalk`), the chips (`chat/chips.ts`, four at most), the grammars (`chat/grammar.ts`, `chat/accept-grammar.ts`), the closing end message (`end_reached`). The home is the chat only when `settings.explainer.aiEnabled && settings.guided.chatHome && aiAvailableRecently(...)` (`apps/desktop/src/guided/landing.ts`); otherwise the walk-through.
- The sidebar is built in both shells (`apps/desktop/src/components/Sidebar.tsx`, `GuidedNavContext` in `guided/GuidedShell.tsx`, `NAV_ROUTES` and `sidebarKeyFor` in `App.tsx`). The strip holds the brand, Back and a title; no right-hand control except Cancel while scanning.
- The walk-through is built: `guided/screens/{Guided,PlanScreen,BatchStep,FixStep,ShowStep,PermissionStep,PaywallStep,AcceptScreen,WhatWillRun}.tsx`, `guided/{GuidedWelcome,SinceScreen,EndScreen,StepFrame,StepLine,WatchStrip}.tsx`, `guided/{actions,primary,effects,core}.ts`. The chat reaches the step machinery through the bridge, not through these screens.
- The expert shell is built: `screens/{Overview,Findings,FindingDetail,Settings,Welcome,Scanning}.tsx`, drawn by `App.tsx` for the routes `overview`, `findings`, `finding`, `settings`, and for the pre-onboarding Welcome when `settings.guided.home` is false.
- The menu bar watch is built with the window of DESIGN-WATCH-WINDOW (`apps/desktop/src/watch/WatchWindow.tsx`): status, two meta lines, the unreadable row, the judge line, the check-up row with "Up next", the ask field, the connect line, the item with "and N more", the source line, one primary, "Ask why this matters", the footer with two links. The notification fires on a transition into act now only (`apps/desktop/src-tauri/src/watch/notify.rs`, `cycle.rs` `conclude`).
- The journal is in progress (TASKS 39): `packages/core/src/journal/**` and `apps/desktop/src/journal/scope.ts` are in the tree; the "What did you check?" chip, the `JOURNAL` copy block and the typed forms of `docs/DESIGN-JOURNAL.md` section 5 are not yet.
- The harness (`apps/desktop/qa/harness.ts`) has 300 distinct shot names: 89 `chat-*`, 88 `guided-*`, 16 `watch-window-*`, 16 `daily-*`, 15 `settings-*`, 12 `overview-*`, 12 `finding-*`, 10 `fix-*`, 6 `findings-*`, 5 `scanning-*`, 5 `coverage-*`, 4 `permission-*`, 3 `welcome-*`, and 19 singles. The whole walk is 1256 shots (light and dark, two sizes).

## Decisions taken where the brief left room

- **One home, one shell, no mode.** The chat screen is the home for everyone, with or without an AI. `settings.guided.home` and `settings.guided.chatHome` go. The walk-through goes as a mode; its step machinery stays because the chat's cards run on it. Why: two homes and a mode switch are the complication the users named; the chat already draws every step as a card.
- **With no AI the chat still answers.** The composer stays, and its placeholder says what the app can answer by itself: the chip actions typed in words, "leave the firewall alone", "later", "what did you check". A sentence the grammars do not match gets one line with one link to Connect. Why: a text field that does nothing is worse than none, and the grammars already exist (`chat/grammar.ts`, `accept-grammar.ts`, the chip-label match in `controller.ts` `chipFromText`).
- **The first run is one sentence and one button.** The brief says "one button and nothing else". The button alone tells a new person nothing about what will happen on their Mac, so one authored sentence sits above it: the existing `WELCOME.body` ("I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac."). No disclosure, no link, no composer, no chips, no gear until the button is pressed. The owner can cut the sentence (open question 1). The button is `READY.button`, "Check my Mac" (12 characters, already in `guided/copy.ts`).
- **The check-up is one line in the chat column.** The 17-row scanning screen goes. One `p.chat-progress` line counts the areas as the pacer reveals them; Cancel stays the strip's one icon button while scanning, as today. The old transcript is not kept on screen under the line: its cards would be tappable or greyed, both wrong; it is cleared as "Check again" clears it today.
- **The result card is the recipe card, grown.** It has a headline with the count and the grade word, every batchable row ticked, the locked rows under a lock with one unlock line, the choice, passphrase and pane rows under "Then I'll show you:" also ticked, one primary, one "Details" link. It is a new `ChatCard.kind`, `result`, drawn from the same `buildRecipe` document. Why: the recipe card already has the checkbox rows, the narrowing after a run, the walk through the later items and the harness shots; the result card adds the lock rows, the later rows as checkboxes and the headline.
- **An untick means "not this time", nothing more.** Unticking writes nothing. A "Leave it alone" link appears beside an unticked row and writes `accepted` (permanent, undone with "Ask me again" on the finding's Details page). Why: the snooze and "third Later asks" machinery belonged to a walk that no longer exists as a mode; one visible choice (tick or not) and one durable word (leave it alone) is the whole vocabulary. The follow-up cards keep their "Do this later" link and the third-Later ask, since they are one at a time and the person is mid-flow.
- **The primary is "Fix these for me".** The brief offers "Fix the ticked ones". The existing `BATCH.button` is shorter (16 characters), already pinned, and the ticks define "these". When only pane rows are ticked, the primary is `SHOW.button` "Show me where", because nothing will be fixed for them. Disabled with nothing ticked.
- **The lock lives on the rows, and the paywall card goes.** Locked rows are drawn, unticked and disabled, with a lock glyph, in their natural place. Under them one line: "3 more in the full version. Unlock". "Unlock" opens the licence field in place with a text link to the shop. `paywallSnoozedUntil` is no longer written or read. Why: a lock a person can see on the thing it locks needs no screen and no snooze.
- **Three chips at most.** `MAX_CHIPS` becomes 3. The chips "Do it for me", "Show me the list" and "Where do I start?" go: the card's primary, the card's rows and the card's first ticked row are those things. Their typed forms keep answering.
- **The opening is the card.** The since rows, the plan reading's model block and the end reading go from the chat. The daily reading line stays as one meta line above the card, and the "since last time" diff becomes one meta line under it when non-empty. The plan reading call stays for the step lines under follow-up cards; the end reading call stops. Why: the owner asked for the headline and the card; a model paragraph above a list of checkboxes is the thing people scrolled past. Open question 2 records this as a reversal of a request from the day before.
- **The expert screens stay behind "Details".** The Overview, the list and a finding are unchanged inside, reached from the card's one link and from the chat's "Details:" rows, and left with the strip's Back. Nothing else links to them: the sidebar goes, the Overview's "Rescan" goes home and starts the check in the chat.
- **Settings behind one gear.** The gear is the first icon-only control on a main-window screen. DESIGN-WATCH-WINDOW's "no icon-only control" rule was written for the 320 px window's audience; the owner asked for a gear, so the rule gains the exception and the gear gets an `aria-label` and a `title`. Settings shrink to Your AI (with About you inside), the menu bar watch, Licence, Privacy, Developer mode, About.
- **The watch's login item follows the watch switch.** A background job that stops when the window closes is not a background job. "Keep an eye on my Mac from the menu bar" on writes the LaunchAgent (`autostart_enable`) and off removes it (`watch_set_enabled(false)` already does). The separate "Start when I log in" switch goes. This is open question 3, because it installs a login item on every licensed Mac with the watch on.
- **Notifications are graded by the rating.** Calm: nothing. Something to look at: at most one in any rolling 24 hours, fixed body, only on a transition from calm with an item to show. Act now: as today. The tap on either opens the main window on the chat with the watch card for the current rating. Why rolling 24 hours and not the local day: one timestamp in `watch.json` and one test with a fake clock, the same shape as the act ledger.
- **The window is four rows.** The state word, one line, one button, "Open Talos Labs". The judge line, the check-up row, "Up next", the ask field, the connect line, the unreadable row, the source line and the ask link go. The judge keeps running in Rust (it rates and picks probes); its sentence is drawn in the chat's investigation rows only.
- **Stopped and failed are chat lines.** "I stopped before finishing." with "Check again", and "I couldn't finish checking." with "Try again", drawn as the first-run message is: one line, one primary. No separate screens.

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

Then "Preparing your report." for the pacer's last phase, then the result card (section 3). From the second launch on, the check starts on its own as the app opens and the column goes straight to the progress line. The gear appears in the strip once `settings.onboarded` is true and the scan is not running.

With no AI connected, after the result card, once per 14 days:

> Connect your AI to ask me things from here. Connect my AI ›

and the composer reads "Ask what is urgent, or what I checked." With an AI connected the composer reads "Ask me, or tell me what to do." as today. There is never a screen before the check, and the Connect screen is only reached from that line, from Settings, or from the chat's `change_ai` card.

### What the code does

- `apps/desktop/src/app/router.ts`: `Route` loses `{ name: "guided" }` and `{ name: "chat" }` and gains `{ name: "home" }`. `HOME` is `{ name: "home" }`. `returnTo` on `connect`, `fishy`, `coverage` and `week` may be `home`. `BACK_LABELS.home` is "Home" (`apps/desktop/src/app/labels.ts`). `NAV_LABELS`, `NAV_ROUTES`, `SidebarKey`, `NavKey`'s sidebar use and `sidebarKeyFor` go.
- `apps/desktop/src/guided/state.ts`: `GuidedPhase` becomes `first_run | scanning | stopped | failed | chat`. `welcome`, `since`, `plan`, `step` and `end` go. `StepState` loses `question`, `later_flash` and `ask_accept`; the rest stays for the readers in `runFix.ts`, `runBatch.ts`, `runShow.ts`, `runPermission.ts` and for `ChatSettledState`. `GuidedController` becomes `{ phase, start(), chat }`. `ChatBridge` loses `resumed`, `stepByStep()`, `leaveChat()`, `toChat()` and `snoozePaywall()`; `unlock()` stays for the licence field on the card.
- `apps/desktop/src/guided/landing.ts`: `landed()` always sets the `chat` phase. The `chatHome` decision, `aiAvailableRecently`, `core.resume` and the `since`, `plan` and `end` branches go. `rebuilt()` keeps the `chat` case only. `requestPlanBrief` stays (the step lines); the `brief("end", ...)` call in `chat-bridge.ts` or wherever the end reading is requested goes.
- `apps/desktop/src/guided/useGuided.ts`: the initial phase is `first_run` when `!settings.onboarded`, else `scanning`. The Enter-key handler for the step primary goes. `progress` goes.
- `apps/desktop/src/guided/screens/Home.tsx` replaces `Guided.tsx`: `first_run`, `stopped` and `failed` draw `ChatStart`; `scanning` draws `ChatProgress`; `chat` draws `ChatScreen`.
- New `apps/desktop/src/chat/ChatStart.tsx`: `div.chat` with one `div.chat-app` (the sentence, or the stopped or failed headline) and one `button.button.button-primary.chat-start` ("Check my Mac", "Check again" or "Try again"). Developer mode adds the `SCAN_ERROR_LABELS` line on `failed`. No foot, no status element beyond the one `ChatStatus`.
- New `apps/desktop/src/chat/ChatProgress.tsx`: `div.chat` with `div.chat-app` holding `p.chat-progress[role="status"]`: the spinner icon (`ICONS.spinner`, static under reduced motion) and the line built from `useScanPacer` (`CHAT.progress` with `revealed` and `SECTION_KEYS.length`, then `CHAT.progressPreparing` in the `preparing` phase). The Automation prompt during the `loginItems` row reads `PROMPTING_ROW_COPY` on the same line. The pacer, its timing and `foundSoFar` stay in `scan/useScanPacer.ts`; `screens/Scanning.tsx` goes.
- `apps/desktop/src/App.tsx`: one branch for `home` (the guided shell, bare of sidebar); the `connect`, `fishy`, `coverage` and `week` branches unchanged minus `GuidedNavContext`; the expert branch for `overview`, `findings`, `finding` and `settings` keeps `ExpertTitlebar` and `.shell-body` and drops the `Sidebar`. The pre-onboarding branches collapse into the `home` branch (`ChatStart` is a phase, not a shell). `ScanningShell` goes: the strip's Cancel is drawn by `GuidedShell` from a new `scanning` prop (`actions` as today), and the `home` branch passes it while `scanning` is true. The `leaveChat` effect, the `onChatRoute` effect, `useAiLastAvailable`, `guidedHome`, `showChat`, `items`, `onSelect`, `nav` and the `continueNote.kind === "fda"` expert branch go. `launchScan` requires `settings.onboarded` only. `onWelcomeStart` becomes `onStart`: `updateSettings({ onboarded: true })` then `guided.start()`.
- `apps/desktop/src/guided/GuidedShell.tsx`: `GuidedNavContext` and `GuidedNav` go; the shell is always `shell-bare` in layout (the `.shell-body` grid has one column). The strip draws the brand, Back when `router.canGoBack`, the title, then at the right either the scan's Cancel (`actions`) or the gear: `button.icon-button.strip-gear` with `Icon icon={ICONS.settings}`, `aria-label` "Settings", `title` "Settings", hidden on the `settings` route and before `onboarded`. `ExpertTitlebar` in `App.tsx` draws the same gear through a shared `StripGear` component (`apps/desktop/src/components/StripGear.tsx`).
- `apps/desktop/src/settings/index.ts`: `GuidedSettings` and `AppSettings.guided` go; `parseSettings` ignores a stored `guided` block. `WatchSettings.startAtLogin` goes (section 6).
- `apps/desktop/src/guided/continue.ts`: the continue kind `guided` becomes `home`; `readContinue` accepts `guided` as `home` for one version.
- `packages/core/src/guided/memory.ts`: `aiLastAvailable` and `AI_LAST_AVAILABLE_TTL_MS` go; `paywallSnoozedUntil` goes; `parseGuidedMemory` drops both fields silently. `aiAvailableRecently` in `packages/core/src/guided/accepted.ts` or wherever it lives goes.
- `apps/desktop/src/chat/useChat.ts`: the composer state gains `noAi: boolean` from `!aiUsable` (through `useApp`); `ChatComposer.tsx` reads `CHAT.placeholderNoAi` when set. `controller.send()` with `noAi` and no grammar match dispatches `notice_added` with `CHAT.noAi` and the way out `{ kind: "link", label: WATCH_WINDOW.connectLink, route: { name: "connect", returnTo: { name: "home" } } }`, and makes no call. The connect invitation: after `opened`, when `!aiUsable` and `memory.aiAskedAt` is null or older than `AI_ASK_AGAIN_MS` (14 days, the Connect screen's constant), the hook dispatches `notice_added` with `WATCH_WINDOW.connectLine` (moved to `CHAT.connectLine`) and the same way out, and writes `aiAskedAt` so the line is not drawn again for 14 days.

### Contracts

```ts
// apps/desktop/src/app/router.ts (B)
export type Route = { name: "home" } | { name: "overview" } | { name: "findings"; ... } | { name: "finding"; ruleId } | { name: "settings" } | { name: "connect"; returnTo } | { name: "fishy"; returnTo; start? } | { name: "coverage"; returnTo } | { name: "week"; returnTo };
export const HOME: Route = { name: "home" };

// apps/desktop/src/guided/state.ts (B)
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

Session B: `app/router.ts`, `router.test.ts`, `app/labels.ts` (`BACK_LABELS`, the `NAV_*` removal), `guided/state.ts`, `guided/useGuided.ts`, `guided/landing.ts`, `landing.test.ts`, `guided/continue.ts`, `continue.test.ts`, `guided/chat-bridge.ts`, `guided/screens/Home.tsx` (new), `guided/screens/Guided.tsx` (deleted), `guided/GuidedShell.tsx`, `GuidedShell.test.tsx`, `shell.test.ts`, `components/StripGear.tsx` (new), `components/Sidebar.tsx` and `Sidebar.test.ts` (deleted), `chat/ChatStart.tsx` (new, with `ChatStart.test.tsx`), `chat/ChatProgress.tsx` (new, with `ChatProgress.test.tsx`), `chat/ChatComposer.tsx`, `chat/useChat.ts`, `chat/controller.ts`, `chat/state.ts` (`WayOut`), `scan/useAiLastAvailable.ts` (deleted), `settings/index.ts` (the `guided` block, region-local, list sent to A first), `screens/Scanning.tsx` (deleted, region-local, list sent to A first), `screens/Welcome.tsx` (deleted, same), `App.tsx` (the shell, route, sidebar and welcome regions), `App.test.ts`, `App.reopen.test.ts`, `styles/{base,guided,chat,components}.css`, `qa/harness.ts` (the guided, chat and shell regions), `docs/SECURITY-MODEL.md` Data at rest rows for Settings and Guided memory.
Session A: `screens/Settings.tsx` (the `CheckUpSection` deletion lands in A's Settings package, section 5; until then it reads a settings field that no longer exists, so B's P0 commit replaces its three switches with nothing as a region-local edit and A takes the section from there).

### Tests and shots

- `router.test.ts`: `home` is the root; Back labels read "Back to Home" from the Overview and from a finding opened from the chat.
- `landing.test.ts`: `landed()` sets `chat` with AI off, with AI on, with a diff, with nothing to fix; never `plan`, `since` or `end`.
- `useGuided.chat.test.ts`: the initial phase is `first_run` before onboarding and `scanning` after; `start()` from `first_run`, `stopped` and `failed`.
- `ChatStart.test.tsx`: one `.button-primary`, no `.chat-foot`, no `.guided-link`; the three variants.
- `ChatProgress.test.tsx`: the line reads "Checking your Mac. 0 of 17 areas." at `revealed` 0, "6 of 17" at 6, "Preparing your report." in the `preparing` phase, `PROMPTING_ROW_COPY` while prompting; one `[role="status"]` on the page.
- `useChat.test.tsx`: with `aiUsable` false the placeholder is `CHAT.placeholderNoAi`, a typed sentence with no grammar match draws `CHAT.noAi` with one link and makes no call, "what is urgent" still answers; the connect line draws once and writes `aiAskedAt`, and not within 14 days.
- `App.test.ts`: no `aside.sidebar` anywhere; the gear on every onboarded screen except Settings and while scanning; the gear navigates to `settings`; Cmd+, still works; the Overview's Rescan goes home and starts the check.
- Harness: new `home-first-run` (900x600 too), `home-progress` (`pace` real, volatile), `home-stopped`, `home-failed`, `home-no-ai-composer`, `home-no-ai-refusal`, `home-connect-line`, `home-gear`, `home-wide` (1512x900, the column centred at `(width - 560) / 2`). `assertWide` loses the sidebar term. `nav()` goes; the walks that used it reach screens through the gear and the card's "Details" link. Every remaining shot re-baselines once (the sidebar is gone from all of them).

### Security model

Data at rest, `Settings` row: "the onboarded flag, the two check-up switches" becomes "the onboarded flag"; `talos.continue` holds the kind `home`; the watch keys lose `watch.startAtLogin`. `Guided memory` row: "the paywall and permission snooze dates" becomes "the permission snooze date"; `aiLastAvailable` is not named (it never was) and goes. No boundary moves.

## 2. The diagnosis in the chat

### What the person sees

The progress line of section 1 while the check runs. When the plan holds the Full Disk Access step (rule 028 `unknown` with `needs_full_disk_access`, not asked in 30 days), one line under the result card:

> I couldn't check your web browser. macOS needs one switch flipped. Show me where ›

Tap "Show me where": the pane opens and the line becomes "I've opened the right page. Find Talos Labs in the list and switch it on." (on a dev build, `DEV_BUILD_FDA_COPY` instead of the second sentence). When macOS needs a relaunch (`reopen_needed`): "Nearly there. macOS applies this once Talos Labs reopens. Quit and reopen ›". On the relaunch the check runs and the result card lands with the browser rows read. When the grant lands without a relaunch: "Done. I'll check your browser now." and the browsers section is re-read for free.

### What the code does

- The permission step stays in `buildGuidedPlan` (`packages/core/src/guided/plan.ts`); the chat draws it as a `notice`, never a card, so the result card keeps the one primary.
- `apps/desktop/src/chat/state.ts`: `WayOut` gains `{ kind: "action"; label: string; action: "permission" | "reopen" }`. `ChatNotice.tsx` draws it as `button.guided-link` calling `handlers.permission()` or `handlers.reopen()`.
- `apps/desktop/src/chat/useChat.ts`: after `opened`, when `plan.steps` holds `permission:full_disk_access` and `bridge.permission` is `not_granted`, dispatch `notice_added` with `PERMISSION.line` and the `permission` way out, and write `permissionAskedAt.full_disk_access` through the bridge (`later(step)` writes it today; the bridge gains `markPermissionAsked()`). The hook mirrors `bridge.permission` into the notice: `watching` replaces the text with `PERMISSION.opened` plus `PERMISSION.where` and no way out; `reopen_needed` replaces it with `PERMISSION.nearly` plus `PERMISSION.reopenBody` and the `reopen` way out; `granted` replaces it with `PERMISSION.granted` and calls `scan.recheck(["browsers"])`. A `notice_replaced { id, text, wayOut }` action is added to the reducer.
- `controller.permission()` calls `bridge.run(permissionStep)` (today's path: `writeContinue({ kind: "home" })`, then the pane); `controller.reopen()` calls `bridge.reopen()`, a new bridge member wrapping `reopenForPermission` in `guided/runPermission.ts`.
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
```

### Files, tests, shots

Session B: `chat/{state,reduce,controller,useChat,ChatNotice}.ts(x)`, `guided/chat-bridge.ts`, `guided/runPermission.ts` (the `phase.kind !== "step"` guard in `observePermission` becomes a `chat` guard), `guided/copy.ts` (`PERMISSION.line`). Tests: `useChat.test.tsx` draws the line only with the step and `not_granted`, writes `permissionAskedAt`, mirrors the four states, makes no call; `state.test.ts` `notice_replaced`. Harness: `home-permission-line`, `home-permission-watching`, `home-permission-reopen` replace `guided-permission`, `guided-permission-watching`, `guided-permission-reopen`; `permission-*` (the Settings rows) re-baseline. Security model: none.

## 3. The result card

### What the person sees

Dev machine, licensed, after the check:

> Today: ◎ Calm. Day 3 of nothing changed.
> Since last time: 2 fixed, 1 new.
> ┌──────────────────────────────────────────────────────┐
> │ 7 things to fix. Your Mac: Poor.                     │
> │ ⛔ One of these is urgent.                            │
> │                                                      │
> │  ☑ The firewall is off                               │
> │  ☑ Your Mac answers strangers on the network         │
> │  ☑ App Store apps do not update on their own         │
> │  ☑ Anyone nearby can send you files                  │
> │                                                      │
> │  Then I'll show you:                                 │
> │  ☑ ⛔ Your disk is not locked                         │
> │  ☑ A shared folder has no password                   │
> │  ☐ Your Mac has no backup      Leave it alone        │
> │                                                      │
> │  macOS asks for your password once.                  │
> │                                                      │
> │              [ Fix these for me ]                    │
> │                    Details                           │
> └──────────────────────────────────────────────────────┘
> [What is urgent?] [What did you check?] [Your week]

Unlicensed, the same Mac (the free three are 002, 001 and 010):

> ┌──────────────────────────────────────────────────────┐
> │ 7 things to fix. Your Mac: Poor.                     │
> │ ⛔ One of these is urgent.                            │
> │  ☑ The firewall is off                               │
> │  🔒 ☐ Your Mac answers strangers on the network      │
> │  🔒 ☐ App Store apps do not update on their own      │
> │  🔒 ☐ Anyone nearby can send you files               │
> │  3 more in the full version. Unlock ›                │
> │                                                      │
> │  Then I'll show you:                                 │
> │  ☑ ⛔ Your disk is not locked                         │
> │  ☑ An update is waiting                              │
> │  🔒 ☐ A shared folder has no password                │
> │  🔒 ☐ Your Mac has no backup                         │
> │                                                      │
> │  macOS asks for your password once.                  │
> │              [ Fix these for me ]                    │
> │                    Details                           │
> └──────────────────────────────────────────────────────┘

"Unlock" opens, in place under the line, the licence field and a text link "Buy the full version, €24 a year". A valid key re-draws the card with the locks gone and the rows ticked.

Tap "Fix these for me": the primary and the link go, the ticked rows become a plain list, the activity rows draw under it ("Getting ready", "Fixing 4 things · your password", "Checking it worked"), macOS asks once, then each row reads done or did not change, with "Done. 4 things fixed." Then the first "Then I'll show you" card lands live, one at a time, each with its own primary and macOS's own dialog where needed, exactly the follow-up cards of DESIGN-ITERATION-5 section 8 ("the walk"). A batch row that did not change becomes a show card in the walk when it has a pane. When the last settles:

> 6 fixed, 1 still open. I'll keep checking from the menu bar.
> [Check again] [What did you check?] [Write this up]

### What the code does

- `packages/core/src/chat/transcript.ts` (B): `ChatCard.kind` gains `"result"`. `CARD_KIND_FOR` is unchanged (no intent maps to it; the opening draws it).
- `apps/desktop/src/chat/state.ts` (B): `RecipeCardState` gains `tickedLater: readonly RuleId[]` (a subset of the `later` ids in `document.later` whose reason is `needs_choice`, `needs_passphrase` or `settings_link`). `CardSeed.recipe` is reused for the result card. `ChatAction` gains `recipe_toggled_later { cardId, ruleId }` and `row_left_alone { cardId, ruleId }` (removes the row after the accept). `card_result` and `recipe_narrowed` already narrow the rows after a run.
- `apps/desktop/src/chat/cards.ts` (B): `resultSeed(plan, allowed, report, grade, counts)` builds the seed: `document` from `buildRecipe(plan, allowed, { reportId }, null)`, `ticked = document.run`, `tickedLater` = every later id with a row reason, `locked = document.locked`. `cardContent` for `result`: `headline` from `RESULT.title` (count and `GRADE_LABELS[report.score.grade]`; the variants in section 9), `urgent` when any row's rule is critical, `checklist` (the run rows), `locked` rows (new field: `{ ruleId, text }[]`), `later` rows as `{ ruleId, text, ticked }[]` (new shape; the plain string list stays for the mid-chat recipe card), `meta` the password line when any ticked run row has `needsPassword` (contract 5 of DESIGN-ITERATION-5), `primary` `BATCH.button` when `ticked.length > 0` or any ticked later row has reason `needs_choice` or `needs_passphrase`, else `SHOW.button`, `link` `END.details`, `foot` null (the "one at a time" sentence is replaced by the "Then I'll show you:" label). The count: `document.run.length + laterRows.length + document.locked.length`.
- `apps/desktop/src/chat/ChatCard.tsx` (B): the `result` kind draws, in order: the headline (with the critical icon when urgent), the urgent line, `ul.guided-list.recipe-list` of run rows (checkbox, headline, the severity icon on a critical or high row), the locked rows (`li.guided-row.chat-row-locked`: `Icon ICONS.lock`, a disabled unticked checkbox, the headline) and `p.chat-card-meta.chat-unlock` with `CHAT.moreLocked` and `button.chat-row-link` "Unlock" that toggles `div.guided-licence` (the existing `LicenceField` with `onUnlocked` → `handlers.licenceAccepted(cardId)`, and `onBuy` as a `button.link-button.chat-unlock-buy` with `PAYWALL.buy`), then `p.chat-card-meta.chat-recipe-then` "Then I'll show you:" and the later rows as the same checkbox list, each unticked row carrying `button.chat-row-link` "Leave it alone" (`handlers.leaveAloneRow(cardId, ruleId)`), then the password meta, the primary, the link. The per-row link is not a `.guided-link`, so the card keeps at most one. The lock rows and the unlock line are drawn only when `document.locked` is non-empty and the person is unlicensed.
- `apps/desktop/src/chat/controller.ts` (B): `primary` for `result`: refuse while the scan is busy; `run = ticked ∩ allowed.batch`; `laterSteps` = the plan's steps whose rule is in `tickedLater`, in plan order; when `run` is non-empty, `startStep(card, stepForIntent(batch narrowed to run))` and `scheduleWalk(laterSteps)` after the settle (the existing walk); when `run` is empty and `laterSteps` is non-empty, `startWalk(label, [seedForStep(laterSteps[0])])` with the rest queued; when both are empty the primary is disabled and nothing runs. `leaveAloneRow(cardId, ruleId)`: `bridge.accept([ruleId])`, `note("accepted", [ruleId])`, dispatch `row_left_alone`; the recipe's rows follow `allowed` on the next `recipe_narrowed`. `licenceAccepted(cardId)`: `bridge.unlock()` then `recipe_narrowed` with the new `allowed.batch` and the locks removed (`recipe_unlocked { cardId, document }`).
- The closing line replaces `end_reached`'s groups: `endIfDone()` dispatches `end_reached` with `title` from `RESULT.closing` (fixed = `bridge.fixed.length`, open = `bridge.undone().length + (licensed ? 0 : plan.locked.length)`), `body` `WATCH_ON.nextTime` when the watch is active else `END.nextTime`, `groups: []`, `brief: null`. `ChatApp.tsx` draws no groups when empty. `END.chosen`, `END.leftAlone`, `END.technical`, `END.waiting`, `END.locked` are no longer drawn in the chat (the Overview and Settings Privacy keep them).
- `apps/desktop/src/chat/reduce.ts` (B): `opened` builds the app message with `headline: null`, `body` the since line (`CHAT.sinceLine` from the diff counts, or null), `reading`, `label: "opening"`, then lands `action.resultSeed` as the live card. `openingStep` goes. `announce` reads the card's headline. `step_appended` goes with `resumed`.
- The urgent item: the chip "What is urgent?" answers with `CHAT.urgentLead`, the item's why, and its card as a row (`rowsOnly: true` while the result card is idle); a tapped row promotes and the result card demotes to a row reading "I can fix N things for you now." (`recipeRow`, existing). Every model intent card lands as a row while the result card is idle, for the same reason; once the result card has resolved, the existing rules apply.
- `packages/core/src/chat/recipe.ts` (A): unchanged. `buildAllowed` (A's edit from iteration 5) already bars accepted ids.

### Contracts

```ts
// apps/desktop/src/chat/state.ts (B)
export interface RecipeCardState { readonly document: RecipeDocument; readonly ticked: readonly RuleId[]; readonly tickedLater: readonly RuleId[]; }
// ChatAction gains
| { type: "recipe_toggled_later"; cardId; ruleId }
| { type: "row_left_alone"; at; cardId; ruleId }
| { type: "recipe_unlocked"; at; cardId; document: RecipeDocument }
// apps/desktop/src/chat/cards.ts (B)
export function resultSeed(plan: GuidedPlan, allowed: Allowed, report: ScanReport, licensed: boolean): CardSeed;
// CardContent gains
readonly lockedRows: readonly { ruleId: RuleId; text: string }[];
readonly laterRows: readonly { ruleId: RuleId; text: string; ticked: boolean }[];
// apps/desktop/src/chat/handlers.ts (B), ChatHandlers gains
toggleLater(cardId: string, ruleId: RuleId): void;
leaveAloneRow(cardId: string, ruleId: RuleId): void;
unlockToggle(cardId: string): void;
// packages/core/src/chat/transcript.ts (B)
ChatCard["kind"] gains "result"
```

The DOM, pinned by the harness: `div.chat-card[data-kind="result"]` with `h2.chat-card-headline`, `ul.recipe-list` (run rows), `li.chat-row-locked` (locked rows), `p.chat-unlock` with `button.chat-row-link`, `p.chat-recipe-then`, a second `ul.recipe-list[data-later]`, `button.chat-row-link` per unticked later row, `p.chat-card-meta` (password), one `button.button-primary`, one `button.guided-link`.

### Files, tests, shots

Session B: `chat/{state,reduce,cards,controller,handlers,ChatCard,ChatApp,useChat,chips}.ts(x)`, `packages/core/src/chat/transcript.ts` (the one kind row), `guided/copy.ts` (`RESULT`), `styles/chat.css` (`.chat-row-locked`, `.chat-unlock`, `.chat-row-link`, `.recipe-list[data-later]`), `guided/chat-bridge.ts` (`endPlan` stays; the end reading request goes), `qa/harness.ts` (chat region).
Tests: `cards.test.ts` (`resultSeed` on the licensed and unlicensed dev machine: the run, later and locked sets, the count, the primary label with and without ticks, the password meta); `state.test.ts` (the three new actions); `useChat.test.tsx` and `useChat.recipe.test.tsx` (the opening lands the result card and no other card; unticking a run row drops it from the `fix_preview_batch` argument; unticking a later row keeps it out of the walk; "Leave it alone" on a row accepts and removes it with no call; "Unlock" opens the field and a demo key removes the locks; the primary with only pane rows ticked reads "Show me where"; the walk runs the later rows in plan order; the closing line's counts); `ChatCard.test.tsx` (at most one `.button-primary` and one `.guided-link` on the result card in every state; `.chat-row-link` count equals the unticked later rows plus one when locked; the critical icon on an urgent row); `copy.test.ts` (`RESULT`).
Harness: `chat-result-card`, `chat-result-card-free`, `chat-result-unlock-open`, `chat-result-unlocked`, `chat-result-untick`, `chat-result-leave-alone`, `chat-result-working` (volatile), `chat-result-done`, `chat-result-walk-share`, `chat-result-walk-show`, `chat-result-closing`, `chat-result-only-panes`, `chat-result-nothing` replace `chat-recipe-*` (5), `chat-lock-card`, `chat-lock-meta`, `chat-opening*` (7), `chat-batch-*`, `chat-do-them-all`, `chat-end`, `chat-end-brief`, `end-accepted-group`. Assertions on the result shots: exactly one `.button-primary` in `.chat`; `__talosDemoCalls` records `fix_preview_batch` with the ticked ids only on `chat-result-working`; no call on `chat-result-card`.

### Security model

None. The batch carries rule ids only; the ticked set is re-validated by `fix_preview_batch`. The sentence under "The chat task" ("draws every batchable id as a row the person can untick") already describes the result card.

## 4. The chat around it

### Chips

`MAX_CHIPS` is 3 in `apps/desktop/src/chat/chips.ts`. `ChipId` loses `do_it_for_me`, `show_list` and `what_first` and gains `what_checked` (DESIGN-JOURNAL section 5, in the same package). The table:

| context (`contextOf`) | chips |
|---|---|
| opening, something to fix | What is urgent? (only when a critical or high row exists) · What did you check? · Your week (two or more days of history) else Write this up |
| opening, nothing to fix | Check again · What did you check? · Your week or Write this up |
| result (a card resolved, the closing line) | What's next? (while a step is undone) · Check again · What did you check? |
| end (the closing line, nothing undone) | Check again · What did you check? · Write this up |
| offer (an app answer with a row or card) | Why? (AI usable and the card names one rule) · What's next? · What if I leave it? |
| later (a card declined) | Ask again tomorrow · What if I leave it? · What's next? |
| reminded | What if I leave it? · What's next? · Check again |
| what_if | Leave it alone · What's next? · Check again |
| watch (a look or act message) | Look into this · Watch closer · What's next? |
| round | Watch closer · What's next? · Check again |
| closer, list, scope | What's next? · Check again · What did you check? |
| composer disabled | the same rows without Why? |

The typed forms of the three removed chips keep working in `grammar.ts`: "show me the list" draws the rows as today (`show_list` stays an internal answer, not a chip), "where do I start" answers the first undone step as a row, "do it for me" and "fix everything" tick every row of the result card and tap its primary (a new `do_it_for_me` grammar case that calls `controller.primary(resultCardId)` when the result card is idle, else falls through to the model).

### The opening

One app message (`label: "opening"`): the daily reading line (`DailyCard` `line` size, as DESIGN-DAILY section 3), the since line (`CHAT.sinceLine`, "Since last time: {f} fixed, {n} new." with the singular forms, only when the diff is non-empty), then the result card. No plan reading block, no since rows, no urgent paragraph outside the card. With nothing to fix: the card reads "Nothing to fix. Your Mac: Good." with no rows and no primary, and the chips are the "nothing" row; with nothing readable, `END.unreadableAll` as the card's headline and the permission line under it when the plan holds the step.

### Typed turns

Unchanged: the guard, the chip-label match, the accept grammar, the later grammar, the journal forms, then the model with the existing intents and `validateChat`. A model turn's cards land as rows while the result card is idle (section 3). `relatedRuleIds` draw "Details: {headline}" rows as today. With no AI, section 1's refusal line.

### Files, tests, shots

Session B: `chat/{chips,grammar,controller,reduce,state}.ts`, `chips.test.ts` (every context yields at most three, never a removed chip, the opening's conditional first slot), `grammar.test.ts` (the three typed forms), `useChat.test.tsx` (the opening draws the reading line, the since line and the card and nothing else; no `.guided-model` under the opening). Harness: `chat-chips-opening`, `chat-chips-end`, `chat-opening-since-line` replace `chat-opening-since`, `chat-opening-brief`, `chat-opening-reminder` (the reminder lead stays as a line above the card and keeps `chat-opening-reminder`). Security model: none.

## 5. The expert screens and Settings

### What the person sees

"Details" on the result card opens the Overview in the expert shell: the strip reads "Back" (aria "Back to Home"), the gear, no sidebar. The Overview keeps its score card, the daily card, "Next three fixes", the permission cards and its "All checks" button; the list and a finding open from it as today and Back returns one step. A "Details: {headline}" row in the chat opens the finding directly; Back returns to the chat with the transcript intact (the store keyed by `reportId`, unchanged). The Overview's "Rescan" action goes home and starts the check.

The gear opens Settings, in this order:

1. **Your AI.** The switch, the provider name and pill, Change, Disconnect, the connection sentence (`CONNECT.disclaimer`, section 6 of DESIGN-ITERATION-5), the Claude sentence, and a disclosure "About you" holding the `ProfileForm` (role, technical level, the two booleans). The form's defaults stand for everyone who never opens it.
2. **Menu bar watch** (licensed only; unlicensed, the Licence section's one line names it). "Keep an eye on my Mac from the menu bar" (on writes the login item, off removes it), "How often" (15 minutes, an hour, 4 hours), "Tell me when something needs doing now" (the notify switch; its description gains the look grade: "One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI."), the not-antivirus sentence.
3. **Licence.** Unchanged.
4. **Privacy.** "What I read" and "What I never read" (the two lists from `screens/Welcome.tsx`, moved to `app/labels.ts` as `PRIVACY_READS` and `PRIVACY_NEVER_READS`), the privacy sentence, the two permission rows (Full Disk Access, Automation) with their status and button, "Things you chose to leave" rows (each opening its finding), and the journal export of DESIGN-JOURNAL section 7 when it lands.
5. **Developer mode.** The switch, "Show the plan expanded in fix sheets", the home block (the plan as rows, the memory JSON with Reset, "Run the check-up now", "Skip the cooldown", "Plan JSON"), the provider info lines. "About you" leaves this section.
6. **About.** Unchanged.

Gone: the Check-up section (its three switches), the separate Permissions section, the separate "Things you chose to leave" section, the `settings_watch` landing's "Start when I log in" row.

### What the code does

- `App.tsx` (B): the expert branch drops the `Sidebar`; `ExpertTitlebar` draws `StripGear`; `RouteToolbar`'s Rescan action for `overview` and `findings` becomes `() => { router.root(HOME); guided.start(); }`. `screenFor` loses `guided` and `chat`.
- `screens/Overview.tsx` (A): unchanged inside; its "Rescan" is the toolbar's.
- `screens/Settings.tsx`, `screens/YourAiSection.tsx`, `screens/WatchSection.tsx` (A): the order above; `AboutYouSection` becomes a `details.settings-disclosure` inside `YourAiSection`; `PermissionsSection` and `AcceptedSection` fold into a new `PrivacySection` with `PRIVACY_SETTINGS` (exists for the journal) gaining `reads`, `neverReads` titles; `CheckUpSection` goes; `WatchSection` loses the login switch and calls `watch.setEnabled(next)` which, in `apps/desktop/src/watch/useWatch.ts` (A), calls `autostart_enable` after `watch_set_enabled(true)` and relies on Rust's existing removal on `false`. The `settings_watch` anchor stays (`watch-heading`).
- `app/labels.ts` (A): `CHECKUP_SETTINGS` goes; `WATCH_SETTINGS.sentence`, `notifyDescription` reworded (section 9); `PRIVACY_READS`, `PRIVACY_NEVER_READS`.

### Files, tests, shots

Session A: `screens/{Settings,YourAiSection,WatchSection,Overview}.tsx`, `screens/screens.test.ts`, `WatchSection.test.tsx`, `watch/useWatch.ts`, `app/labels.ts` (the settings regions), `qa/harness.ts` (the settings, overview and finding regions). Session B: `App.tsx` (the expert branch and `RouteToolbar`), `App.test.ts`.
Tests: `screens.test.ts`: the six sections in order, no `#checkup-heading`, the profile form inside Your AI, the permission rows inside Privacy, the accepted rows inside Privacy; `WatchSection.test.tsx`: the on switch records `watch_set_enabled(true)` then `autostart_enable`, off records `watch_set_enabled(false)` only; `App.test.ts`: Details → Overview → All checks → a finding → Back three times lands on the chat with the transcript.
Harness: `settings-your-ai-about-you`, `settings-privacy` (re-pinned with the lists and the rows), `settings-watch` (re-pinned), `overview-from-details`, `finding-back-to-chat` replace `settings-checkup`, `settings-chat-home`, `overview-with-checkup-row`, `finding-back-from-overview`, `finding-back-from-chat`, `chat-from-sidebar`, `chat-strip` (re-pinned as `home-gear`). Every `overview-*`, `findings-*`, `finding-*`, `settings-*` shot re-baselines (no sidebar).
Security model: the `tauri-plugin-autostart` paragraph: "the agent is removed by `autostart_disable` or by `watch_set_enabled(false)`" gains "and written by the watch switch going on; there is no separate login setting".

## 6. The background job

### What the person sees

- Calm: nothing, ever.
- Something to look at: at most one notification in any 24 hours, "Talos Labs: Something to look at on your Mac. Open me when you have a minute." Tapping it opens the main window on the chat with one card:

> **A new program starts when you log in**
> Bad software often starts this way.
> [Show me]
> This is fine, I know it

  "Show me" opens the fishy flow on the noticed screen with `returnTo: home`; the link acknowledges the signal.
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

First run: the sentence "I'll check your settings on a timer and tell you when something changed." and "Check now". Paused: the status word "Paused until 15:30", "Checked 12 minutes ago", "Check now" (lifts the pause, as today). Look with no item: the `lookEmptyLine` count line and "Show me" (home or week, as today). While checking, the line reads "Checking now" with the static spinner. The licence rule is unchanged: no tray item and no window on an unlicensed Mac.

### What the code does

Rust (Session A):

- `apps/desktop/src-tauri/src/watch/notify.rs`: `pub const LOOK_BODY: &str = "Something to look at on your Mac. Open me when you have a minute.";` `pub enum Grade { Act, Look }`; `pub fn should_notify_look(last_look_at: Option<&str>, notify: bool, now_ms: i64) -> bool` (false when the switch is off or a look notification was sent within `DAY_MS`); `send_look(app)` sends `LOOK_BODY`, emits `watch:notified { signalId, grade: "look" }` and journals `NotificationShown { signal_id, fishy_kind, delivered, grade: Look }`. `send` (act) sets `grade: Act`. `NotifiedPayload` gains `grade`.
- `apps/desktop/src-tauri/src/watch/baseline.rs`: `WatchBaseline.look_notified_at: Option<String>` with `#[serde(default)]`, in `watch.json`.
- `apps/desktop/src-tauri/src/watch/cycle.rs` `conclude`: `Conclusion.notify: Option<Notify>` where `Notify = Act { signal, kind } | Look { signal, kind }`. Act as today. Look when the shown rating is `KeepAnEye`, `previous_rating` was `Calm`, the top item is neither gated nor snoozed, no act notification fires in the same conclusion, and `should_notify_look(baseline.look_notified_at, settings.notify, now_ms)`; then `baseline.look_notified_at = now_text`. The send site calls `notify::send` or `notify::send_look`. Hysteresis holds and a hold never notifies, as today.
- `apps/desktop/src-tauri/src/watch/mod.rs`: `OpenScreen` gains `Watch` ("watch"). `tray.rs`: the notification tap handler opens `OpenScreen::Watch` instead of `Noticed`; the window's look and act primaries also send `watch`. `commands.rs` `watch_open_main` accepts it. `capabilities/watch.json` is unchanged (the same four commands).
- `apps/desktop/src-tauri/src/journal.rs` and `packages/core/src/journal/types.ts`: `notification_shown` gains `grade: "act" | "look"` (default `act` when absent), added to the closed word list and the legend fixture.
- `apps/desktop/src-tauri/src/tray.rs` `rows_for`: first run `[58, 44, 32]`; paused `[24, 20, 44, 32]`; calm `[24, 20, 44, 32]`; look and act with an item `[24, 40, 44, 32]`; look without an item `[24, 20, 44, 32]`. `MAX_WINDOW_HEIGHT` becomes 240. `watch_set_next` and `WatchState.next` stay in the protocol and are no longer drawn; A may remove the push later.

Core and desktop:

- `packages/core/src/ports/watch-port.ts` (A): `WatchOpenScreen` gains `"watch"`; `WatchNotifiedPayload` (or the `watch:notified` listener in `adapters/tauri-watch.ts`) gains `grade`. `adapters/demo-watch.ts` (A): `watch=look` seeds a look item; `notify=look` records a look notification.
- `apps/desktop/src/watch/WatchWindow.tsx`, `height.ts`, `copy.ts` (A): the rows above; `AskField`, `CheckupRow`, `ReasonLine`, the connect line, the unreadable row, `TopItem`'s why, more and source lines, the ask link go. The one line is `checkedLabel` on calm and paused, the headline on look and act with an item, `lookEmptyLine` otherwise. The button is `WATCH.checkNow` on calm, paused and first run; `WATCH.showMe` on look; `WATCH.seeWhatToDo` on act; both open `watch`. `AI_BADGES_SHORT` goes with its one reader.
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
Tests: `notify.rs`: `should_notify_look` with a fake clock (true at 24 h and one ms, false under, false with the switch off); the look body has no `/` or `:`; `cycle.rs`: calm to look with an item notifies once and not on the next cycle, calm to look with no item never, look to look never, a gated top item never, act and look never in one conclusion, the hysteresis hold never; `watch_cases_contract.rs` pins the look body to `copy.ts`; `tray.rs`: `window_height` for every state; `WatchWindow.test.tsx`: four rows per state, no field, no `.guided-model-line`, no `[title]`; `height.test.ts` equals the Rust table; `useChat.test.tsx`: a `watch` open with a look item appends the look card with "Show me", with an act item the act card, with no item nothing; no call.
Harness: `watch-window-calm`, `-look`, `-look-empty`, `-act`, `-first-run`, `-paused`, `-checking` replace the sixteen; `chat-watch-look-card`, `chat-watch-act-card` (from `watch_open=watch`). The harness asserts the content height at or under the Rust height and never a `watch_request_notify_permission` from a tick.

### Security model

"What the app never does", the watch bullet: "notifies only on a transition into "act now", once per item" becomes "notifies on a transition into "act now", once per item, and at most once in 24 hours on a transition into "something to look at" with an item, with a fixed body in both cases; never on calm". "Webview and CSP": the `tauri-plugin-notification` sentence "Rust sends the one act-now banner with the title "Talos Labs" and a fixed body" becomes "Rust sends two fixed-body banners, act now and something to look at"; `watch_open_main`'s screen list gains `watch`. Data at rest, `watch.json`: "the notification dates per signal id" gains "and the date of the last look notification". The journal's `notification_shown` row gains `grade`.

## 7. What goes

Each row names what is deleted, the tests that go with it, the shots that go, and the shots that must be re-baselined because the thing changed under them. "Every shot" means the sidebar's removal re-baselines everything once; the column lists only the shots whose content changes beyond that.

| gone | files deleted | tests deleted | shots deleted | shots re-baselined |
|---|---|---|---|---|
| The guided welcome | `guided/GuidedWelcome.tsx`, `screens/Welcome.tsx`, `components/ProfileForm.tsx` moves to Settings (kept) | `GuidedWelcome.test.tsx` | `guided-welcome`, `guided-welcome-free`, `guided-welcome-watch`, `welcome-no-sidebar`, `welcome-filled`, `welcome-single` | `home-first-run` (new) |
| The scanning screen | `screens/Scanning.tsx` | the `Scanning` cases in `screens.test.ts` | `guided-scanning`, `scanning-paced-2s`, `scanning-paced-5s`, `scanning-preparing`, `scanning-prompting`, `scanning-reduced-motion` | `home-progress`, `home-progress-prompting`, `home-progress-reduced` (new) |
| Since and plan | `guided/SinceScreen.tsx`, `guided/screens/PlanScreen.tsx` | `SinceScreen.test.tsx`, `PlanScreen.brief.test.tsx`, `PlanScreen.daily.test.tsx` | `guided-since`, `guided-plan`, `guided-plan-brief`, `guided-plan-brief-apple`, `guided-plan-brief-none`, `guided-plan-list`, `plan` | `chat-result-card` (new) |
| The step screens | `guided/screens/{BatchStep,FixStep,ShowStep,PermissionStep,PaywallStep,AcceptScreen,WhatWillRun,Guided}.tsx`, `guided/{StepLine,WatchStrip}.tsx`, `guided/primary.ts`, `guided/actions.ts` (all but `start`) | `BatchStep.test.tsx`, `FixStep.test.tsx`, `PermissionStep.test.ts`, `AcceptScreen.test.ts`, `StepLine.test.tsx`, `useGuided.steps.test.ts`, the step cases of `useGuided.test.ts` | `guided-batch-confirm`, `-batch-done`, `-batch-partial`, `-batch-step-line`, `-batch-working`, `-fix-done`, `-fix-failed`, `-fix-single`, `-fix-step-line`, `-fix-still-failing`, `-show`, `-show-passed`, `-show-stale`, `-show-step-line`, `-show-watching`, `-question-backup`, `-permission`, `-permission-reopen`, `-permission-watching`, `-ask-accept`, `-ask-accept-batch`, `-accept-flash`, `-later-notice`, `-dev-what-will-run`, `-explain`, `-explain-after-connect`, `-explain-not-connected`, `-reduced-motion` | the chat's card shots carry the same states (`chat-fix-*`, `chat-show-*`, `chat-activity-*`, `chat-accept*`): re-pinned |
| The paywall step and the lock card | `guided/screens/PaywallStep.tsx` (above), the `lock` kind stays in `ChatCard.kind` for one version and draws nothing | | `guided-paywall`, `guided-paywall-pasted`, `guided-paywall-yearly`, `paywall-with-watch`, `chat-lock-card`, `chat-lock-meta` | `chat-result-card-free`, `chat-result-unlock-open`, `chat-result-unlocked` (new) |
| The end screen | `guided/EndScreen.tsx` (the `urgencyLine` helper moves to `chat/closing.ts`) | `EndScreen.test.ts`, `EndScreen.brief.test.tsx` | `guided-end-*` (16), `end-accepted-group`, `chat-end`, `chat-end-brief` | `chat-result-closing`, `chat-result-closing-nothing` (new) |
| The sidebar and the mode links | `components/Sidebar.tsx`, `GuidedNavContext`, `NAV_LABELS`, `NAV_ROUTES`, `sidebarKeyFor`, the harness `nav()` | `Sidebar.test.ts`, the sidebar cases of `GuidedShell.test.tsx`, `shell.test.ts` and `App.test.ts` | `guided-sidebar-900`, `guided-strip-step-by-step`, `chat-from-sidebar`, `chat-step-by-step-round-trip`, `overview-with-checkup-row` | every shot (the sidebar is gone); `chat-strip` becomes `home-gear` |
| The chat-home decision | `scan/useAiLastAvailable.ts`, `aiAvailableRecently`, `memory.aiLastAvailable`, `settings.guided.*` | its test, the `chatHome` cases of `landing.test.ts` and `useChat.test.tsx`, `memory.test.ts` cases | `settings-chat-home`, `settings-checkup` | `chat-opening-free` → `chat-result-card-free` |
| Settings sections | `CheckUpSection`, `PermissionsSection`, `AcceptedSection`, `AboutYouSection` (folded), `CHECKUP_SETTINGS` | the section cases of `screens.test.ts` | `settings-accepted` | every `settings-*` shot |
| The window's rows | `AskField`, `CheckupRow`, `ReasonLine`, the connect line, the unreadable row, the ask link in `WatchWindow.tsx`; `AI_BADGES_SHORT` | the row cases of `WatchWindow.test.tsx` | `watch-window-calm-reason`, `-calm-apple`, `-calm-no-ai`, `-calm-not-connected`, `-calm-unreadable`, `-calm-no-report`, `-look-reason`, `-look-app`, `-act-reason`, `-closer-hour` | `watch-window-calm`, `-look`, `-look-empty`, `-act`, `-first-run`, `-paused` |
| The three chips | `do_it_for_me`, `show_list`, `what_first` in `chips.ts` | their `chips.test.ts` and `useChat.test.tsx` cases | `chat-urgent` (re-pinned as `chat-chips-opening`), `chat-do-them-all` | every `chat-*` shot (three chips, no sidebar) |

Kept, re-baselined for the sidebar only: `guided-connect-*` (14), `guided-fishy-*` (15), `guided-stopped` and `guided-failed` (renamed `home-stopped`, `home-failed`), `guided-wide` (renamed `home-wide`), `coverage-*`, `daily-*`, `fix-*`, `finding-*`, `findings-*`, `overview-*`, `permission-*`, `ai-*`, `chat-activity-*`, `chat-model-*`, `chat-accept*`, `chat-guard`, `chat-limit*`, `chat-signed-out*`, `chat-stopped`, `chat-stale`, `chat-watch-*`, `chat-apple*`, `chat-reduced-motion`, `chat-dev-calls`, `chat-divider`, `chat-new-pill`, `chat-composer-*`, `chat-recipe-stale` (renamed `chat-result-leave-alone`). The count: about 95 names go, about 30 come, about 235 re-baseline. `qa/motion.ts` loses the welcome drift and the done disc moments; `qa/webkit.ts` keeps `chat-model-waiting` and gains `chat-result-card`.

Kept in the tree with no change: `guided/{runFix,runBatch,runShow,runPermission}.ts`, `guided/core.ts` (`appendSteps`, `finalPlan`, `writeMemory`, `setActive`), `guided/effects.ts` (the report-change rebuild and the permission mirror; the step-phase branches go), `guided/{ConnectScreen,FishyFlow}.tsx` and `guided/fishy/**` (they draw with `StepFrame`, which stays for them), `guided/StepFrame.tsx` (used by Connect, the fishy screens and the coverage screen), `packages/core/src/guided/plan.ts` (the plan is still the pure function behind the card; the `paywall` step stays in the plan and is drawn as the lock rows).

## 8. The free version and the licence

In one sentence each, where it is true:

- **Fixes.** On the result card, under the locked rows: "3 more in the full version. Unlock". The lock is on the rows; `plan.freeFixes` is frozen when the check lands, as today (`buildGuidedPlan` with `gate.freeFixes` in `landed()`), so fixing a free rule does not unlock another.
- **Check again.** The chip, unlicensed, answers the one line `ACTIVITY.refuse.full_version_recheck` "Checking again is in the full version." with the link "Unlock" that opens Settings on Licence; the check on every open stays free. The tree does not gate the chat's `rescan()` today (`controller.ts` `rescan` calls `bridge.rescan()` with no licence read); this document applies the owner's decision of 2026-10-17 (open question 4 records the contradiction). The "Check again" link on a stale show card (`FIX.checkAgain`, one free re-read of the watched sections) stays free: it is part of the fix.
- **The watch.** The closing line's second sentence is `WATCH_ON.nextTime` "I'll keep checking from the menu bar." only when the watch is active; unlicensed it is `END.nextTime` "I'll check again next time you open me." The Licence section keeps `FREE_LINE` and `PAID_LINE`; the tray item exists only when licensed.
- **AI.** Free once connected: the composer, every typed turn and every card are there for the free version; no sentence on the card says so, because there is nothing to buy.

`Gate` (`apps/desktop/src/app/gate.ts`) is unchanged: `licensed`, `freeFixes`, `fixLocked`, `watchLocked`. The chat's `lockedFor(plan, gate)` stays the validator's `locked` list. `PAYWALL.body` and `PAYWALL.buy` stay (the unlock disclosure draws the second); `PAYWALL.notNow`, `thanks` and `carrying` go.

## 9. Copy

Every string lives in `apps/desktop/src/guided/copy.ts` or `apps/desktop/src/app/labels.ts` under the banned list of `copy.test.ts` (`finding`, `findings`, `severity`, `CIS`, `rule`, `rules`, `policy`, `configuration`, `SSH`, `launchd`, `plist`, `daemon`, `sudo`, `Terminal`, `TCC`, `stealth`, `sysadminctl`, `command`, `points`). Scores are from the fixed counter (`syllablesPerWord`, product labels stripped), computed by hand on 2026-10-18 and to be re-run by the build; primaries are at or under 28 characters; chips at or under 25; meta lines, status words and lines with a number are exempt as today.

| key | string | chars | counter | note |
|---|---|---|---|---|
| `FIRST_RUN.body` | I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac. | | 1.19 | `WELCOME.body` renamed; `WELCOME.title`, `start`, `what`, `back`, `reads`, `neverReads` go |
| `FIRST_RUN.button` | Check my Mac | 12 | 1.00 | `READY.button`; `READY` goes |
| `STOPPED`, `FAILED` | unchanged | | | drawn by `ChatStart` |
| `CHAT.progress` | Checking your Mac. {n} of {m} areas. | | exempt (meta) | |
| `CHAT.progressPreparing` | Preparing your report. | | 1.75, exempt (status) | `PREPARING_COPY` moved |
| `CHAT.placeholderNoAi` | Ask what is urgent, or what I checked. | | 1.13 | |
| `CHAT.noAi` | I can answer that once your AI is connected. | | 1.33 | one link, `connectLink` |
| `CHAT.connectLine` | Connect your AI to ask me things from here. | | 1.11 | `WATCH_WINDOW.connectLine` moved; the window no longer draws it |
| `CHAT.connectLink` | Connect my AI | 13 | 1.33 | `WATCH_WINDOW.connectLink` moved |
| `CHAT.sinceLine` | Since last time: {f} fixed, {n} new. | | exempt (meta) | singular forms by the `{n} === 1` rule; a zero part is omitted |
| `PERMISSION.line` | I couldn't check your web browser. macOS needs one switch flipped. | | 1.20 | `PERMISSION.title`, `body`, `notNow` go; `button`, `opened`, `where`, `granted`, `nearly`, `reopenBody`, `reopen` stay |
| `RESULT.title` | {n} things to fix. Your Mac: {grade}. | | 1.00 with Poor, 1.00 with At risk | `GRADE_LABELS` |
| `RESULT.titleOne` | 1 thing to fix. Your Mac: {grade}. | | 1.00 | |
| `RESULT.titleNone` | Nothing to fix. Your Mac: {grade}. | | 1.17 | no rows, no primary |
| `RESULT.titleUnscored` | {n} things to fix. | | 1.00 | `score.value` null |
| `RESULT.then` | Then I'll show you: | | 1.00 | replaces `RECIPE.then` on the result card; `RECIPE.then` stays for the mid-chat recipe card |
| `RESULT.password` | macOS asks for your password once. | | 1.20 | the one-sentence `BATCH.password` P9 owed; `BATCH.password` becomes this string everywhere |
| `RESULT.unlock` | Unlock | 6 | 1.00 | `NEXT.unlock` |
| `RESULT.closing` | {f} fixed, {o} still open. | | exempt (numbers) | then `END.nextTime` or `WATCH_ON.nextTime` |
| `RESULT.closingAll` | All done. Nothing left to fix. | | 1.17 | |
| `RESULT.closingNone` | Nothing fixed, {o} still open. | | exempt | |
| `CHAT.moreLocked`, `moreLockedOne` | unchanged | | | the unlock line |
| `PAYWALL.buy` | Buy the full version, €24 a year | | | a `link-button` inside the unlock disclosure |
| `BATCH.button` | Fix these for me | 16 | 1.00 | the result card's primary |
| `SHOW.button` | Show me where | 13 | 1.00 | the primary when only pane rows are ticked |
| `END.details` | Details | 7 | | the card's one link |
| `CHAT.chips.leaveAlone` | Leave it alone | 14 | | the per-row link |
| `BACK_LABELS.home` | Home | | | `labels.ts` |
| `STRIP.settings` | Settings | | | the gear's `aria-label` and `title`, `labels.ts` |
| `WATCH.lookNotification` | Something to look at on your Mac. Open me when you have a minute. | | 1.21 | Rust `LOOK_BODY`, pinned through `watch-cases.json` |
| `WATCH_SETTINGS.sentence` | It starts when you log in. With this off, I only check when you open me. | | 1.13 | replaces the login switch's description |
| `WATCH_SETTINGS.notifyDescription` | One quiet note a day when something is worth a look, and at once when something needs doing now. Never about the full version or AI. | | 1.24 | |
| `PRIVACY_SETTINGS.reads` | What I read | | 1.00 | `labels.ts` |
| `PRIVACY_SETTINGS.neverReads` | What I never read | | 1.25 | |
| `YOUR_AI.aboutYou` | About you | | 1.00 | the disclosure's summary |

Gone from `copy.ts`: `PLAN` (all but `urgent` and `urgentOne`), `SINCE`, `LATER_FLASH`, `QUESTION.flash`, `PAYWALL.notNow`, `thanks`, `carrying`, `END.allDone`, `allDoneLine`, `partial`, `nothingToday`, `nothingLeft`, `waiting`, `locked`, `leftAlone`, `technical`, `next`, `biggestRisk`, `explained`, `explainedSub`, `NEXT` (all but `unlock`), `CHAT.stepByStep`, `CHAT.chips.doItForMe`, `showList`, `whatFirst`, `CHAT.list`, `ACCEPT.title`, `titleMany`, `body`, `bodyMany`, `primary`, `flash`, `flashMany` (the chat's accept card keeps `CHAT.acceptBody` and `CHAT.accepted`; the third-Later ask on a follow-up card uses `ACCEPT.link` and `ACCEPT.linkMany` as the card's link, as today). `copy.test.ts` loses the paywall and welcome body cases and the eleven-primary count (the ten fishy primaries stay), and gains `RESULT`, `FIRST_RUN`, the new `CHAT` and `PERMISSION` strings, the look body pinned to the fixture.

## 10. Shared contracts

| contract | owner | consumers |
|---|---|---|
| `Route` with `home`, `HOME`, `BACK_LABELS.home` | B | every screen, `App.tsx`, the harness `back()` |
| `GuidedPhase` (five kinds), `GuidedController { phase, start, chat }`, `ChatBridge` minus `resumed`, `stepByStep`, `leaveChat`, `toChat`, `snoozePaywall`, plus `markPermissionAsked`, `reopen` | B | `App.tsx`, `Home.tsx`, `ChatScreen`, `useChat` |
| `GuidedShell` `gear` prop, `StripGear` | B | `App.tsx` both shells |
| `AppSettings` without `guided`, `WatchSettings` without `startAtLogin` | B (P0, region-local) then A | `Settings.tsx`, `WatchSection.tsx`, `useWatch.ts`, `App.tsx` |
| `ChatCard.kind` `result`; `RecipeCardState.tickedLater`; `resultSeed`; `CardContent.lockedRows`, `laterRows`; the result DOM | B | `ChatCard.tsx`, `controller.ts`, the harness `assertChatScreen` |
| `WayOut.action`, `notice_replaced` | B | the permission line, `ChatNotice.tsx` |
| `MAX_CHIPS` 3, `ChipId` minus three plus `what_checked`, the chip table | B | `chips.ts`, `controller.ts`, the harness chip counts |
| `RESULT`, `FIRST_RUN`, `PERMISSION.line`, the `CHAT` additions | B | `copy.test.ts` |
| `OpenScreen::Watch`, `WatchOpenScreen` `"watch"`, `watch:notified { signalId, grade }` | A | `tauri-watch.ts`, `demo-watch.ts`, `App.tsx` `onWatchOpen` (B's region, A sends the case) |
| `notify::Grade`, `LOOK_BODY`, `should_notify_look`, `Conclusion.notify: Option<Notify>`, `look_notified_at` | A | `cycle.rs` tests, `watch_cases_contract.rs`, `copy.ts` `WATCH.lookNotification` |
| `notification_shown.grade` | A | `journal.rs`, `packages/core/src/journal/**`, the legend |
| `ChatDraftSlot.watchCard`, `CardSeed.rating` | B | `useChat.ts`, `cards.ts`, `App.tsx` |
| `rows_for` four-row table, `MAX_WINDOW_HEIGHT` 240, `watch/height.ts` | A | the harness watch shots |
| `WatchSection` on-switch writes the login item through `useWatch.setEnabled` | A | `Settings.tsx`, `WatchSection.test.tsx` |
| `PRIVACY_READS`, `PRIVACY_NEVER_READS`, `PrivacySection` | A | `Settings.tsx`, `screens.test.ts` |

## 11. Build order

Each package leaves `pnpm typecheck`, the desktop and core tests, `cargo test` and the harness green; the harness runs against a static demo build while the other session edits. "Green" allows unreachable files until P3 deletes them.

1. **P0, the home for everyone (B).** `home` route; `GuidedPhase` reduced; `landed()` always chat; `Home.tsx`, `ChatStart.tsx`, `ChatProgress.tsx`; the sidebar removed from both shells; the gear; `settings.guided` and `watch.startAtLogin` removed (region-local in `settings/index.ts` and `Settings.tsx`, list sent to A first); `Scanning.tsx` and `Welcome.tsx` deleted (region-local in `screens/`, same); `useAiLastAvailable` removed; the no-AI composer and refusal; the connect line; the permission line. Harness: the home shots, `nav()` removed, every walk re-baselined once. The walk-through screens still compile and are unreachable. Depends on nothing. The largest package; it may land as two commits (shell and routes; then the lines) as long as each is green.
2. **P1, the result card (B).** `result` kind, `resultSeed`, the rows, the lock rows and unlock disclosure, the later rows as checkboxes, the per-row link, the primary's two labels, the walk from the card, the closing line, `MAX_CHIPS` 3 and the chip table, `openingStep` removed, the since line, the plan reading block removed from the opening, the end reading call removed. Depends on P0.
3. **P2, the deletions (B, with A's one commit for `screens/**` and the Settings sections).** Section 7's table: the step screens, the welcome, since, plan, end, paywall, `actions.ts` and `primary.ts`, the tests and shots named there. A deletes `CheckUpSection`, `PermissionsSection`, `AcceptedSection` and `AboutYouSection` as part of P5 if P5 lands first; otherwise B leaves them compiled and A takes them in P5. Depends on P1 (the closing line replaces the end screen).
4. **P3, the notification grades (A).** `notify.rs`, `baseline.rs`, `cycle.rs`, `mod.rs` (`OpenScreen::Watch`), `tray.rs` tap handler, `commands.rs`, `journal.rs` and the core journal types, `watch-port.ts`, `tauri-watch.ts`, `demo-watch.ts`, `copy.ts` `WATCH.lookNotification`, `watch-cases.json`, SECURITY-MODEL, DESIGN-WATCH section 5. Then B's half in the same day: the `watch` case in `App.tsx`, `ChatDraftSlot.watchCard`, the look card in `cards.ts`, `useChat.ts`. Depends on nothing on the Rust side; the chat half depends on P0.
5. **P4, the window (A).** `WatchWindow.tsx`, `height.ts`, `watch/copy.ts`, `tray.rs` `rows_for` and the cap, `AI_BADGES_SHORT` deleted, the window tests and the seven watch shots, DESIGN-WATCH-WINDOW. Depends on P3 (the primaries send `watch`).
6. **P5, Settings (A).** The six sections, Your AI with About you, Privacy with the lists, the permission rows and the accepted rows, the watch switch writing the login item, `labels.ts`, `screens.test.ts`, the settings shots. Depends on P0 (no `guided` settings) and can run in parallel with P1 to P4.

`docs/TASKS.md` row 40 and `docs/QA-REPORT.md` are appended per package. `readme.md` "The check-up" and "Your AI" paragraphs are rewritten by B after P2; "In-app fixes" and the menu bar paragraph by A after P4.

## 12. File ownership (the two sessions)

The split of `docs/DESIGN-ITERATION-5.md` section 11 and `docs/DESIGN-JOURNAL.md` section 11 holds. For this work:

Session B, the chat side: `apps/desktop/src/chat/**`, `guided/{state,useGuided,landing,chat-bridge,core,effects,continue,runPermission,GuidedShell,copy}.ts(x)` and `copy.test.ts`, `guided/screens/Home.tsx`, every file section 7 deletes under `guided/` and `components/Sidebar.tsx`, `components/StripGear.tsx`, `app/router.ts`, `app/labels.ts` (`BACK_LABELS`, `STRIP`, the `NAV_*` removal), `scan/useAiLastAvailable.ts`, `styles/*.css`, `packages/core/src/chat/transcript.ts` (the one kind row), `packages/core/src/guided/memory.ts` (the two fields), `App.tsx` (the shell, route, sidebar, welcome, `RouteToolbar` and `onWatchOpen` `watch` regions), `App.test.ts`, `qa/harness.ts` (the guided, chat, shell and permission regions), `qa/motion.ts`, `qa/webkit.ts`, `docs/DESIGN-CHAT.md`, `docs/DESIGN-CHAT-UI.md`, `docs/DESIGN-V03.md` section 1, `docs/SECURITY-MODEL.md` Data at rest rows for Settings and Guided memory.

Session A, the watch side: `apps/desktop/src-tauri/**`, `packages/core/src/ports/watch-port.ts`, `packages/core/src/journal/**` and the two journal fixtures, `fixtures/watch-cases.json`, `adapters/{tauri-watch,demo-watch}.ts`, `watch/**`, `screens/**` (Settings and its sections, Overview, Findings, FindingDetail; the two deletions P0 makes there are B's region-local edits by this agreement), `app/labels.ts` (the settings regions), `settings/index.ts` (after P0), `app/demo-boot.ts` (the watch params), `qa/harness.ts` (the watch, settings, overview and finding regions), `docs/DESIGN-WATCH.md`, `docs/DESIGN-WATCH-WINDOW.md`, `docs/DESIGN-JOURNAL.md`, `docs/SECURITY-MODEL.md` (the notification sentences, `watch.json`, `watch_open_main`, the autostart paragraph).

Shared, region-local, the file list sent to the other session first, `git status` before touching, commit by path, never `git add -A`, never checkout, reset or stash: `App.tsx`, `app/labels.ts`, `settings/index.ts`, `guided/copy.ts` (A: the `WATCH` block only), `app/demo-boot.ts`, `qa/harness.ts`, `docs/SECURITY-MODEL.md`, `docs/TASKS.md`, `docs/QA-REPORT.md`, `readme.md`. Neither session edits `apps/desktop/src-tauri/src/watch/cycle.rs` while the other has an uncommitted change in it; A owns it and lands P3 in one commit.

## 13. Security-model lines that change

All wording; no boundary moves. Each is a region-local edit in the session named.

1. "What the app never does", the menu bar watch bullet (A): the clause "and notifies only on a transition into "act now", once per item" becomes "and notifies on a transition into "act now", once per item, and at most once in 24 hours on a transition into "something to look at" with an item, with a fixed body in both cases; never on calm".
2. "Webview and CSP", the four plugins paragraph (A): "`tauri-plugin-notification` (Rust sends the one act-now banner with the title "Talos Labs" and a fixed body …)" becomes "(Rust sends two fixed-body banners with the title "Talos Labs", act now and something to look at …)". The same paragraph's `tauri-plugin-autostart` sentence gains "written when the watch switch goes on; there is no separate login setting".
3. "Webview and CSP", the `watch_open_main` sentence (A): the screen list gains `watch`.
4. Data at rest, `watch.json` (A): "the gate, snooze and notification dates per signal id" gains ", the date of the last look notification".
5. Data at rest, `Settings` (B): "the onboarded flag, the two check-up switches, the relaunch continuation (`talos.continue`, a kind only), and the four watch keys `watch.enabled`, `watch.startAtLogin`, `watch.everyMinutes`, `watch.notify`" becomes "the onboarded flag, the relaunch continuation (`talos.continue`, the kind `home`), and the three watch keys `watch.enabled`, `watch.everyMinutes`, `watch.notify`".
6. Data at rest, `Guided memory` (B): "the paywall and permission snooze dates" becomes "the permission snooze date".
7. Data at rest, `Daily history` and the journal rows (A): the `notification_shown` event "the signal, the kind, never the body" gains "and the grade".
8. Boundary 4, "The free set is a product gate" (B): "The guided plan freezes `freeFixes` when the check-up lands" becomes "The result card's plan freezes `freeFixes` when the check-up lands"; the rest of the paragraph holds.
9. Boundary 3, "The checkup task" (B): "The webview starts at most four checkup calls per landed plan on its own (the plan reading, the day's paragraph, the end reading and one refresh of it)" becomes "at most two (the plan reading, for its step lines, and the day's paragraph)".

Nothing is added to the command list, the capabilities, the network table or the allow-lists.

## 14. Open questions for the owner

Only what cannot be defaulted; every other choice above has its default.

1. **The sentence over the first button.** The brief says one button and nothing else. The design draws one sentence above it ("I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac."). Default: the sentence stays. Cut it and the first screen is the button alone.
2. **The plan reading and the end reading leave the chat.** On 2026-10-17 the owner asked for AI magic and the two readings were built (TASKS 10). This brief asks for the headline and the card. Default: the readings are not drawn in the chat; the plan call still runs for the step lines under the follow-up cards; the daily paragraph stays on "Your week" and the Overview. Keeping the plan reading would put a model paragraph between the headline and the card's rows.
3. **The login item follows the watch switch.** Turning the watch on writes a LaunchAgent under `~/Library/LaunchAgents`, so the background job runs after a reboot without the window. Today that is a separate switch, off by default. Default: folded, on with the watch. The alternative keeps the switch under the watch section and the job does not run until the person opens the app after a reboot.
4. **"Check again" is paid in the chat.** The owner's decision of 2026-10-17 (TASKS 14) says the licence buys Check again; the tree's chat chip is not gated and DESIGN-V03 called the rescan free. Default: the chip is gated as the decision says; the check on every open is free. Say if the rescan should stay free.
5. **The look notification's wording and cadence.** "Something to look at on your Mac. Open me when you have a minute." at most once in a rolling 24 hours, only on a transition from calm with an item. Default as written. Neither the body nor "once a day" has been read by a non-technical person.

## 15. What only a real Mac can verify

- The look notification under Terminal's name on `pnpm desktop` and under the app's on a signed build; the tap landing on the chat with the look card; whether macOS groups it with an act banner sent the same day.
- One administrator dialog for a result card with every batchable row ticked (16 on a fully failing Mac) and the walk through the later rows after it; the "your password" row's timing against the dialog.
- The Full Disk Access line: the pane, "Quit and reopen", the relaunch with `talos.continue` kind `home`, the check on reopen and the result card with the browser rows read; the "Talos Labs" row on a bundled build only.
- The window at the four-row heights under a menu bar on a 13-inch display, light and dark, the button's focus on show under `Accessory`.
- The gear's hit target beside the traffic lights at (18, 18) and the strip's drag region at 900 and 1512 px; the gear under `window-inactive`.
- VoiceOver reading the result card: the checkbox rows, the lock rows as disabled, the per-row "Leave it alone", the unlock disclosure, and the one status element announcing the card's headline once.
- The LaunchAgent written by the watch switch on a signed build: the "Allow in the Background" row, and rule 023 listing it as "Talos Labs" as today.
- A Claude turn from the new home: the first second (bubble, caret, "Writing") with the result card above it, and whether the card's rows stay still while the reply streams.
