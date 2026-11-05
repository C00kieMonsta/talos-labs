# Talos Labs tiers: the free version and the full version

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

## 0. Status and the maintainer's rules

Status: built through step 10 on 2026-10-21, with the final regression recorded in 7fcc925 and docs/archive/QA-HISTORY.md. Not yet verified by the maintainer on a real Mac. The site and Creem price release gate remains open (TASKS row 49).

Note, 2026-10-21: `docs/design/DESIGN-V1-NO-ADMIN.md` changes which fixes run in the app. Five do (013, 025, 029, 030, 032), none with the administrator password. The 16 fixes that needed it open their System Settings pane or give steps, the same in both versions. So P1's "every in-app fix" means those five, the expert 017 fix and its Undo are gone, and no version raises an admin dialog.

the maintainer agreed these tiers on 2026-10-20. They replace the decision of 2026-10-17 (docs/TASKS.md row 14) that AI is free once connected and that the top three fixes are free.

> F1. Free runs the full check-up, and the score and grade are the real ones; they count every finding.
>
> F2. Free shows every critical failing finding in full, with how to fix it yourself: "Show me where" when the rule has a Settings pane, else its manual steps. Free has no in-app fix at all: no "Fix these for me", no single in-app fix, no expert fix, no admin dialog. The manual route for a critical finding is never locked (never hold a critical fix hostage; no scare copy).
>
> F3. Free shows every other failing finding only as a count with a lock, for example "9 more findings in the full version", and the existing unlock line. "For you to check" (review findings, which need no fix) and "Couldn't check" (unknown findings and the permission rows) stay visible in free.
>
> F4. Free keeps Apple Intelligence on this Mac (the on-device helper) for explanations and chat answers. Connecting ChatGPT or Claude (the claude_plan provider through the person's own Claude Code) is in the full version. A free person who connected one earlier keeps it stored but the app does not use it until a licence is active; Settings says so in one plain line. Developer-mode providers (Claude API key, Ollama) follow the same rule as ChatGPT and Claude.
>
> P1. The full version has every in-app fix, "Check again", the menu bar watch (regular checks), connecting ChatGPT or Claude, and later the malware features (a separate research workflow is assessing them; leave a placeholder only).
>
> P2. The price becomes EUR 39 a year (it was EUR 24); nobody has bought yet. The shop and site live in another repo (aboxho) and are out of scope except as a listed follow-up.

### Facts about the tree that shape this design

- TL-MAC-001 (FileVault) is the only critical rule. It is a `deep_link` rule with pane `filevault` (packages/core/src/rules/macos/tl-mac-001.ts:38-39). No critical rule is `in_app` or `manual`. So free names at most one failing item today, and the in-app and by-hand critical paths below have no catalogue rule. They need synthetic tests.
- "finding" and "findings" are banned words in every guided and app string (packages/core/src/guided/words.ts:2; apps/desktop/src/guided/copy.test.ts:13; apps/desktop/src/app/labels.test.ts:18). the maintainer's example "9 more findings in the full version" fails both tests. This design says "things" instead (section 7, question 1).
- The dev-machine fixture fails 10 rules: 001 (critical), 002, 010, 022, 029 (high), 026, 032 (medium), 003, 011, 014 (low). Score 34, At risk. Unlicensed under this design: one to-fix item shown in full (001) and 7 counted under To fix (002, 003, 010, 011, 022, 026, 032). Under Set aside, 014 is shown in full, since the app leaves it to the person in both versions (section 7, question 3), and 029 (for tech users) is counted. So 8 items are hidden. the maintainer's example said "9 more"; the difference is 014. I ran `buildGuidedPlan` and `tallyOf` on the fixture with `tsx` on 2026-10-20 to get the lists. The move of 014 follows from question 3's default.
- Every macOS fixture with a failure also fails 001 (dev-machine, fresh-install, unsigned-build). No fixture shows the free home with nothing critical failing. This design adds one: `filevault-on`, the dev machine with its disk locked (5.2). It fails 9 rules (002, 003, 010, 011, 014, 022, 026, 029, 032), 7 of them to fix. Score 54, Poor. I ran `evaluate` on it with `tsx` on 2026-10-21.
- Rust reads the licence only as the watch's `licensed` flag (apps/desktop/src-tauri/src/watch/mod.rs:875-878; tray.rs:358-360). `fix_apply`, `fix_apply_batch` and the AI commands never check a licence. F2 stays enforced in the webview, as the fix gate is today. F4 is enforced in the webview plus one Rust hold. The watch picks its own model from watch-settings.json (`choose_judge`, watch/cycle.rs:1393-1433), and `watch::start` runs a cycle at once on the stored flag, before the webview has read the licence and pushed (watch/mod.rs:924-937). A key can turn invalid with no push: a build dated after `updatesUntil`, or a revocation shipped in a new build. That first cycle could then call ChatGPT or start Claude Code. 2.7 adds the hold.
- The app shows no price. "Buy a licence" opens `BUY_URL` https://taloslabs.si/shop (apps/desktop/src-tauri/src/commands.rs:496). P2 needs no app change.
- Line numbers are from the working tree on 2026-10-20 at 0ccaf06. Another session had uncommitted edits then in CheckUpPanel.tsx, CheckUpPanel.test.tsx, derive.test.ts, panel.css, qa/README.md and DESIGN-HOME-V2.md, so a cited line there can move by one or two.

### Lanes for paths in neither list

For this work only:

| path | lane | reason |
|---|---|---|
| packages/core/src/ports/license-port.ts | A | the `Feature` type sits with the licence |
| packages/core/src/index.ts | A for the license exports, B for the guided and chat exports | one export line each |
| packages/core/src/explainer/context.ts | B | its callers are the chat, the plan reading and App |
| packages/core/src/ports/explainer-port.ts, explainer/on-device-prompt.ts, explainer/system-prompt.ts | B | the `hidden` count on ExplainerContext and its prompt sentence (2.5) |
| packages/core/src/fixtures/filevault-on.ts (new), fixtures/index.ts | B | the no-urgent shape is the home's (1.1) |
| packages/core/test/explainer/remote.test.ts | B | it only drops `freeFixRuleIds` |
| apps/desktop/src/settings/** | B | `effectiveExplainer` is read by App.tsx |
| apps/desktop/src/scan/** (ai-connect.ts, useAiConnect.ts, useBrief.test.tsx) | B | the Connect screen's controller |
| apps/desktop/src/main.tsx | B | it mounts App |
| apps/desktop/src/app/context.ts, container.ts, testing.ts, App.test.ts | B | App builds the context |
| apps/desktop/src/app/gate.testing.ts (new) | A | the Gate stub sits beside gate.ts |
| apps/desktop/src/app/labels.test.ts | shared | it pins labels.ts regions and lane A's screen constants |
| apps/desktop/qa/README.md | shared | it describes the harness shots |
| apps/desktop/src/styles/panel.css | B | the panel's count line, Unlock and "Show me how"; the `.row-locked` rules (panel.css:468-490, 678) go. It has uncommitted lane B edits today |
| apps/desktop/src/styles/screens.css, components.css | A | the Overview and Findings count lines; FixCard's unfolded steps |
| docs/LICENSING.md, docs/design/SECURITY-DETAILS.md, docs/DISTRIBUTION.md, docs/design/DESIGN-ACCEPT.md | A | licence, gate and "Leave it alone" |
| docs/archive/DESIGN-SIMPLE.md, docs/archive/DESIGN-HOME-V2.md, docs/design/DESIGN-AI.md, docs/design/DESIGN-CHAT.md | B | home, chat and AI |
| LICENSE.md, CHANGELOG.md | A drafts, the maintainer approves | legal text |

## 1. What the person sees

Every example is the dev-machine fixture unless it says otherwise. "Free" means no valid licence. Everything a licensed person sees stays as it is today, except the copy listed in 1.11.

### 1.1 The home panel's result card

Free, dev machine:

- Band title: "8 things to fix. Your Mac: At risk." (`RESULT.title`, unchanged). The count is `tally.toFix`, every to-fix item, as F1 asks.
- Urgent line: "This one is urgent." (`RESULT.urgentOne`). `urgentOf` reads the drawn rows (apps/desktop/src/checkup/rows.ts:162-166), and one row is drawn.
- Aside line under the title: "2 set aside still count in the grade." (`RESULT.setAside`, unchanged, a link to the Full check-up).
- Rows: one row. Ticked checkbox, the critical mark, "Your disk is not locked", the note "I'll show you where". No other row is drawn. There are no `.row-locked` rows any more.
- Under the rows, the count line: "7 more things to fix in the full version." then the link "Unlock". Unlock opens the licence field in place, as today: "Paste your licence key", "Buy a licence", "Your key arrives by email."
- The permission line stays: "I couldn't check your web browser. macOS needs one switch flipped." with its button. After the grant, 028 is drawn by name if it fails, since it is left to the person in both versions (question 3).
- Unlicensed, the hidden line ("1 more is hidden for your level. Change it in Settings") goes. An item for tech users that is not critical is in the full-version count at every level, so following the link would change nothing but the numbers (2.4). Licensed, the line stays.
- Foot: the primary reads "Show me where" (`SHOW.button`), then the Full check-up link. With the row unticked the primary is a disabled "Show me where". Today it is a disabled "Fix these for me" (apps/desktop/src/checkup/CheckUpPanel.tsx:160). Free never draws "Fix these for me".

The band's 8 equals the drawn row plus the count line: 1 + 7.

Free, a Mac with FileVault on (the `filevault-on` fixture, 5.2). FileVault is on by default on a Mac set up through Setup Assistant, so this is probably the first free home most people see. I did not check usage data.

- Title "7 things to fix. Your Mac: Poor." No urgent line. No rows.
- The count line has nothing drawn above it, so it reads "All 7 are in the full version." then "Unlock".
- The aside line "2 set aside still count in the grade." and the permission line, as on the dev machine.
- Foot: one primary, "Full check-up", because 3 items are for you to check and 1 couldn't be checked. It gives one next step besides Unlock. With no review and no couldn't-check item the foot has no primary.
- Chat opening: "I found 7 things." then "All 7 are in the full version." with "Unlock". Today `primaryLabel([])` is null (rows.ts:110-113), so no second line would be said.

A critical rule with an in-app fix and a Settings pane (synthetic) draws like 001: a ticked row with "I'll show you where". Its walk card opens the pane and watches the rule's `fix.apply.recheck` sections.

A critical rule with no pane, in-app or manual (synthetic), draws as a row with no checkbox and the link "Show me how". The link opens its finding page, where the steps are unfolded. It takes no part in the primary.

The walk: "Show me where" lands 001's card in the panel slot. System Settings opens at FileVault. The watch re-reads `diskEncryption` every 3 s, as today. Nothing runs on the Mac.

The closing, free:

- 001 fixed: "1 fixed, 7 still open." then "I'll check again next time you open me." No row is drawn. The count line reads "All 7 are in the full version." with "Unlock". Foot: the Full check-up link only ("Check again" stays paid, PanelFoot.tsx:58-68).
- 001 not done: "Nothing fixed, 8 still open." One still-open row, 001. Then "7 more things to fix in the full version." with "Unlock".

The folded bar: "8 things to fix · At risk", "1 ticked", "1 urgent". `barText` already ignores locked rows (apps/desktop/src/guided/screens/HomeBar.tsx:29), and none are in view any more.

### 1.2 The Set aside list on the home, and "Do it now"

The home draws set-aside rows only when nothing is left to fix (derive.ts:352). Free rules for that list:

- A critical set-aside row is always drawn by name with its reason line.
- A failing item the app leaves to the person in both versions (`LEFT_ALONE`, plan.ts:14) is drawn by name with its reason line, as for a licensed person (question 3).
- Every other set-aside item of the drawn reasons (put off, chosen, left alone) is folded into one count line after the rows: "{n} more in the full version." with "Unlock". With no row above it the line reads "All {n} are in the full version.", or "It is in the full version." for one.
- Unlicensed, items for tech users join that count line and the hidden line is not drawn: free would count them at any level. Licensed, the hidden line stays as today.

How each row reads, free:

- A put-off critical row: "Your disk is not locked", "Put off until 23 Oct", link "Do it now". "Do it now" drops the dates, lands the rule's own card in the panel slot and the list counts it again: "1 thing to fix. Your Mac: At risk." For 001 the card is the show card. Its primary is "Show me where". It never runs a fix. A by-hand critical row (synthetic) has no step, so it shows "Show me how" in place of "Do it now".
- A chosen critical row ("Leave it alone" earlier): "Your disk is not locked", "You chose to leave it", link "Show me where". The link opens the FileVault pane and changes no state. With no pane the link reads "Show me how" and opens the finding page. This is the do-it-yourself route F2 asks for. The same link is drawn for a licensed person, so there is one rule.
- Any other non-critical row is never drawn in free. It is only counted.

the maintainer's put-off shape (every to-fix item put off, `ALL_PUT_OFF` in qa/harness.ts:2884), free:

- Title "Nothing for me to fix now. 10 wait on you. Your Mac: At risk." (`RESULT.titleAside` as the working tree has it, copy.ts:60).
- Urgent "Still urgent: your disk is not locked."
- Two rows: 001 with "Do it now", and 014 with its reason line.
- "8 more in the full version. Unlock" (the seven put-off non-critical items and 029).
- No hidden line. The Overview's Set aside card counts the same 8 (1.4).

### 1.3 The chat

Free, dev machine, Apple Intelligence available:

- Opening: "I found 8 things. One is urgent: your disk is not locked." then "Tick what you want done in the list, then tap Show me where." Both strings exist today. The count includes the hidden items (reduce.ts:211-215), as F1 asks.
- Free with no drawn row (`filevault-on`): "I found 7 things." then "All 7 are in the full version." with "Unlock" (1.1).
- Chips: "What is urgent? · What did you check? · Your week". "Check again" is not offered unlicensed (chips.ts:41, 259, unchanged).
- "What is urgent?" answers with 001's card. Its candidates are plan steps (controller.ts:834-845), and free has no step for a hidden item. With no urgent step it answers "Nothing is urgent right now." (`CHAT.urgentNone`), licensed or not. Today it echoes the question and answers nothing (controller.ts:961-964).
- Typed "do it for me" ticks the drawn rows and answers "All ticked. Tap Show me where when you're ready." With no drawn row it answers "I fix things for you in the full version." On a critical rule the refusal also lands the rule's free route: its show card when it has a pane, else the "Show me how" link to its finding page.
- Typed "show the list": 001's row, then once "7 more things to fix in the full version." (controller.ts:1013). With no drawn row and hidden items to fix it answers "All 7 things to fix are in the full version." (`CHAT.listLocked`) with "Unlock". Today that branch says "Nothing to fix right now. Ask me again after the next check." (controller.ts:1004-1008, copy.ts:801): `settledSteps()` is empty, and `aside` is 0 while `tally.toFix` is not. The branch reads `hiddenCount(tally.toFix, tally)`.
- Typed questions go to Apple Intelligence on this Mac. The model sees the visible items, the real counts and how many items are hidden, not the hidden items (section 2.5). A related item it names that is hidden lands no card.
- "Leave it alone", "Remind me", "What if" and the write-up name visible items only. The write-up's to-do list ends with "7 more things to fix are not listed in the free version." When its later or left section drops a hidden item, that section ends with "1 more set aside is not listed in the free version." The write-up is the person's own report, so these lines state a fact and sell nothing.
- "Look into this" and "Watch this more closely" keep their full-version lines (controller.ts:214, 566, 606, 613, 746; copy.ts:687-689, unchanged). The "check again" refusal gains a second sentence: "Checking again is in the full version. I check everything each time you open me."
- With no usable AI, unlicensed, the refusal names the route that works, first match wins:
  - Apple Intelligence off on a Mac that can run it: "Turn on Apple Intelligence and I can answer that." with `AI_OPEN_APPLE_SETTINGS`.
  - This Mac cannot run it and a remote provider is stored: "I answer with ChatGPT again once you have a licence." with "Unlock". The name follows the stored provider, as in 1.6.
  - This Mac cannot run it and nothing is stored: "I can answer that with ChatGPT or Claude in the full version." with "Unlock". The names follow `offered`, as `CONNECT.freeNote` does (1.7). With neither offered it reads "I can't answer that on this Mac." with no link.
- The ChatFoot connect line ("Connect your AI to ask me things from here." with "Connect my AI", ChatFoot.tsx:27-33) is not drawn while `connect.locked` holds and this Mac cannot run Apple Intelligence. Its Connect screen would offer nothing to pick without paying (1.7). Settings already hides "Change" in this state (App.tsx:722).
- Licensed, `CHAT.noAi`, `CHAT.connectLine` and `CHAT.connectLink` stay as today (copy.ts:811-813).
- A free person with ChatGPT or Claude stored and Apple Intelligence usable sees the same chat, answered on this Mac. The chat says nothing about the stored sign-in. Settings says it (1.6).

### 1.4 The Full check-up (Overview) and All checks (Findings)

Overview, free, dev machine:

- Score card: the real meter (34), "At risk", and the four tiles with the real numbers: To fix 8, Set aside 2, For you to check 3, Couldn't check 1.
- To fix card, heading "To fix 8": one row, 001, with the cost word "Open System Settings". Then "7 more things to fix in the full version." and "Unlock", which opens the licence field in place.
- Set aside card, heading "Set aside 2": 014 by name with its reason line, since the app leaves it to the person in both versions. Then "1 more in the full version." for 029. No second Unlock. The first count line on a screen holds the one Unlock.
- Suggested order: drawn when at least one failing item is visible. It ranks visible items only. Today it ranks every finding by headline (Overview.tsx:99-118).
- Couldn't check: unchanged.

Overview, free, `filevault-on`: the real meter (54), "Poor"; To fix 7 with no row and "All 7 are in the full version." with "Unlock"; Set aside as on the dev machine.

All checks, free:

- To fix: 001, then the count line with "Unlock".
- Set aside: 014, then the count line.
- For you to check: 017, 023, 025 by headline. 017 reads "Steps" and 025 reads "Open System Settings" as the cost word. Today both read "Fix in app" (FindingCard.tsx:9-13), which free does not offer.
- Couldn't check: 028. Passed: unchanged.
- Filters: a count line counts the hidden items that match the severity and category filters. "High" draws no To fix row, so the line takes the alone form, as in 1.1: "All 3 are in the full version." (002, 010, 022).
- The Suggested order aside follows the Overview rule.

### 1.5 A finding's page

Free, a critical failing item (001): unchanged. "How to fix it", "Open System Settings", the steps, the AI card on Apple Intelligence, "Leave it alone", and the recheck card's note.

Free, a review item with an in-app fix:

- 025: "Open System Settings" leads (login items pane). The steps are unfolded, not under "Do it in System Settings instead". No apply button, no password caption.
- 017: the steps are unfolded. No apply button.
- Under the fix card, the offer: title "I can do this for you in the full version", body "A licence lets me make this change for you. It also adds Check again and the menu bar watch.", then the licence field.
- 017's "Undo" card (PolicyUndoCard, FindingDetail.tsx:218-220) stays free. It reverses a change the app made under a licence. It calls `scan.previewFix("TL-MAC-017", { kind: "revert" })`, which goes through `fix_preview` and `fix_apply` behind the admin dialog. This is the one fix id the webview sends unlicensed. A person whose licence lapsed or was refunded can then remove the app's own policy without Terminal. This was question 5; it is now a rule.

Free, a critical item with an in-app fix (synthetic): the pane or the steps, as for 001, and no offer. An urgent item with a pay-to-fix offer under it is the pattern F2 rules out.
- 023 is a `deep_link`: unchanged, and no offer, since the full version does the same thing.

Free, a hidden item (reached through a stale link or Back after a licence removal):

- Title "This item is in the full version".
- Body "The free version shows urgent items in full. A licence shows every item and fixes what I can for you."
- The licence field. Nothing else: no severity, no evidence, no "Why it matters", no AI card, no recheck, no "Leave it alone".
- A valid key draws the whole page in place.

The recheck card, free, reads "Checking one item again is in the full version. I check everything each time you open me." The second sentence today points at the Overview's Rescan (FindingDetail.tsx:44), which DESIGN-SIMPLE section 8 removed.

### 1.6 Settings

Your AI, free:

- The row names what is used: "On this Mac", with Apple Intelligence's pill ("Ready", "Needs Apple Intelligence", "This Mac can't run it").
- With ChatGPT, Claude, a Claude API key or Local Ollama stored, one line under the row: "ChatGPT stays set up. I use it again once you have a licence." The name follows the stored provider: "Claude", "Claude API key", "Local Ollama".
- "Disconnect" stays for a stored ChatGPT or Claude sign-in. It clears the sign-in and sets the stored provider to On this Mac, so the line goes.
- The switch "Explain things with my AI" turns Apple Intelligence on or off. It never overwrites the stored choice.
- "Change" opens the Connect screen of 1.7.

Licence, free:

- "Free: the check-up, how to fix urgent things yourself, and AI on this Mac"
- `PAID_LINE` sells the app's features, not a provider (question 16). With ChatGPT or Claude offered in this build (`ai_connect_offered`): "A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan." With neither offered: "A licence lets me fix things for you. It adds Check again and the menu bar watch."
- With a provider offered, one line under it: "ChatGPT or Claude use is billed to your own plan." (`CONNECT.billed`). The names are the offered ones.
- The licence field, unchanged. The malware features get no copy until they are built.

Watch: no section while unlicensed (Settings.tsx:684, unchanged).

Developer mode, free: the provider radios still write the stored choice. The Your AI line covers a stored Claude API key or Ollama. No second line.

About: the privacy sentence reads the provider in use. Free reads "Nothing leaves this Mac. AI explanations are written here by Apple Intelligence." (labels.ts:428-430, unchanged code).

### 1.7 The Connect screen

Free:

- "ChatGPT", plan slot "Plus or Pro, in the full version", not selectable.
- "Claude", plan slot "Pro or Max, in the full version", not selectable. The plan stays named, so a person on a free ChatGPT or Claude account does not buy a licence and then meet "That account's plan doesn't include this." (copy.ts:241).
- "On this Mac", "Apple Intelligence, no account", selected by default. Shown only when this Mac can run it, as today.
- Under the rows: "ChatGPT and Claude are in the full version.", then "ChatGPT or Claude use is billed to your own plan.", then "Unlock", which opens the licence field in place. A valid key makes both rows selectable at once.
- Both lines name only the providers this build offers (`offered.chatgpt`, `offered.claude_plan`): "ChatGPT is in the full version." or "Claude is in the full version.". With neither offered there is no note, no billing line and no Unlock.
- Primary "Use this Mac". Link "Not now". The disclaimer line stays.
- A row this build does not offer still reads "Not available yet", licence or not.
- On a Mac that cannot run Apple Intelligence there is no primary, only the two locked rows, the line and "Unlock".
- Free with ChatGPT or Claude stored, "Use this Mac" turns the AI on and keeps the stored provider and its sign-in.

### 1.8 The menu bar window

Free has no menu bar item and no window. The tray item exists only while the watch is on and licensed (tray.rs:358-360), and Settings has no Watch section. Nothing changes in the menu bar. When the malware features are built they go behind the same licence (question 15).

One daily line changes. The watch never runs in free, so from the second day the home band and the Overview would read "Checked. The watch didn't run." on every check-up (`DAILY.clause.checked`, copy.ts:901; packages/core/src/daily/document.ts:118-123, reading.ts:42-43). That reports a paid feature as failed. Unlicensed, the `checked` clause reads "I read it when you opened me." (`DAILY.clause.checkedFree`, lane A DAILY region). Licensed with the watch off, today's line stays.

### 1.9 The first run

- Title "Let's check your Mac." (unchanged).
- Body "I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac." Today it says "fix what I can" (copy.ts:19), which free cannot. "Show you what to fix" would not hold either on a free Mac with nothing critical failing, where the result is a count and a lock. The new line holds for both tiers and names no AI.
- Button "Check my Mac" (unchanged).

### 1.10 A licence pasted, a licence removed

- Pasted on the result card: the hidden rows join the list ticked, the count line goes, the primary becomes "Fix these for me" (controller.ts:1283-1309, unchanged). 001 keeps its show step for this check-up.
- Pasted with ChatGPT or Claude stored: the next answer comes from that provider. The visible transcript and the result card stay. Before the first remote call the chat says "Answers now come from ChatGPT. What you ask leaves this Mac." The model's history starts at the key: no turn typed while About said "Nothing leaves this Mac" reaches OpenAI or Anthropic (2.7). Today a provider change resets the transcript (useChat.ts:447-466), so on-device turns never reach a remote model; this keeps that guarantee.
- Removed in Settings: the hidden set comes back at once on every surface. The cards already landed stay. Any in-app fix tap answers "I fix things for you in the full version." On a critical rule the refusal also lands its free route: the show card when the rule has a pane, else the "Show me how" link to its finding page. The next check-up lands free. A running Claude chat process ends.

### 1.11 Every new or changed string

Guided strings (apps/desktop/src/guided/copy.ts) obey the banned list and the 1.6 counter of copy.test.ts; strings with a number are exempt. App strings (labels.ts and the screen constants) obey labels.test.ts: 120 characters, two sentences, 80 a sentence, the banned list and the never-words. I ran both counters over every string below on 2026-10-20, and over the rows added after review on 2026-10-21. A string with `{name}` or `{names}` was measured with each provider name; the range is given.

| key | file | string | chars | counter | was |
|---|---|---|---|---|---|
| `FIRST_RUN.body` | guided/copy.ts | I'll look at your Mac's safety settings and tell you how it stands. Nothing leaves your Mac. | 92 | 1.29 | "...and fix what I can..." |
| `STOPPED.button` | guided/copy.ts | Start again | 11 | 1.50 | "Check again", which Settings sells as a paid feature |
| `RESULT.showHow` | guided/copy.ts | Show me how | 11 | 1.00 | new: the by-hand row link and the aside link with no pane |
| `RESULT.lockedAlone` | guided/copy.ts | All {n} are in the full version. | | 1.14, exempt | new: a count line with no row above it, so n is the whole group |
| `RESULT.lockedAloneOne` | guided/copy.ts | It is in the full version. | 26 | 1.17 | new |
| `RESULT.asideLocked` | guided/copy.ts | {n} more in the full version. | | 1.17, exempt | new: the set-aside count line |
| `RESULT.asideLockedOne` | guided/copy.ts | 1 more in the full version. | 27 | 1.20, exempt | new |
| `CHAT.moreLocked` | guided/copy.ts | {n} more things to fix in the full version. | | 1.11, exempt | "{n} more in the full version." |
| `CHAT.moreLockedOne` | guided/copy.ts | 1 more thing to fix in the full version. | 40 | 1.13, exempt | "1 more in the full version." |
| `CHAT.listLocked` | guided/copy.ts | All {n} things to fix are in the full version. | | 1.10, exempt | new: "show the list" with no drawn row |
| `CHAT.listLockedOne` | guided/copy.ts | The one thing to fix is in the full version. | 44 | 1.10 | new |
| `CHAT.urgentNone` | guided/copy.ts | Nothing is urgent right now. | 28 | 1.40 | new: "What is urgent?" with no urgent step, both tiers |
| `CHAT.lines.ticked` | guided/copy.ts | All ticked. Tap {button} when you're ready. | 43 | 1.43 | "...Tap Fix these for me when you're ready." |
| `CHAT.lines.tickedAlready` | guided/copy.ts | They are all ticked. Tap {button}. | 34 | 1.33 | "...Tap Fix these for me." |
| `CHAT.lines.doItFree` | guided/copy.ts | I fix things for you in the full version. | 41 | 1.11 | new |
| `CHAT.lines.nowRemote` | guided/copy.ts | Answers now come from {name}. What you ask leaves this Mac. | 59 to 67 | 1.18 to 1.42 | new: a key turns a stored provider back on |
| `CHAT.noAiAppleOff` | guided/copy.ts | Turn on Apple Intelligence and I can answer that. | 49 | 1.14 | new, unlicensed; with `AI_OPEN_APPLE_SETTINGS` |
| `CHAT.noAiStored` | guided/copy.ts | I answer with {name} again once you have a licence. | 51 to 59 | 1.30 to 1.55 | new, unlicensed; with "Unlock" |
| `CHAT.noAiFull` | guided/copy.ts | I can answer that with {names} in the full version. | 50 to 61 | 1.17 to 1.20 | new, unlicensed; with "Unlock" |
| `CHAT.noAiNone` | guided/copy.ts | I can't answer that on this Mac. | 32 | 1.14 | new: unlicensed, no Apple Intelligence and no provider offered |
| `ACTIVITY.refuse.full_version_recheck` | guided/copy.ts | Checking again is in the full version. I check everything each time you open me. | 80 | 1.47 | "Checking again is in the full version." |
| `ACTIVITY.writeUp.locked.todo` | guided/copy.ts | {n} more things to fix are not listed in the free version. / 1 more thing to fix is not listed in the free version. | 56 at n=7 / 54 | 1.18, exempt | new; replaces the write-up's use of `RESULT.asideLocked` |
| `ACTIVITY.writeUp.locked.aside` | guided/copy.ts | {n} more set aside are not listed in the free version. / 1 more set aside is not listed in the free version. | 52 at n=2 / 51 | 1.30, exempt | new |
| `CONNECT.fullVersion` | guided/copy.ts | Plus or Pro, in the full version / Pro or Max, in the full version | 32 / 31 | 1.14 | new: the locked rows' plan slot, keyed per row |
| `CONNECT.freeNote` | guided/copy.ts | ChatGPT and Claude are in the full version. / ChatGPT is in the full version. / Claude is in the full version. | 43 / 31 / 30 | 1.12 to 1.17 | new; names the offered providers |
| `CONNECT.billed` | guided/copy.ts | {names} use is billed to your own plan. | 38 to 49 | 1.10 to 1.12 | new; the Connect note and Settings > Licence |
| `DAILY.stillOpenCount` | guided/copy.ts | {n} things still open. | | 1.25, exempt | new |
| `DAILY.stillOpenCountOne` | guided/copy.ts | 1 thing still open. | 19 | 1.33, exempt | new |
| `DAILY.clause.checkedFree` | guided/copy.ts | I read it when you opened me. | 29 | 1.29 | new: unlicensed, in place of "The watch didn't run." |
| `YOUR_AI.storedFree` | app/labels.ts | {name} stays set up. I use it again once you have a licence. | 60 to 68 | 1.15 to 1.36 | new |
| `FREE_LINE` | screens/Settings.tsx | Free: the check-up, how to fix urgent things yourself, and AI on this Mac | 73 | 1.21 | "Free: the check-up, your AI and the three most valuable fixes" |
| `PAID_LINE` | screens/Settings.tsx | A licence lets me fix things for you. It adds Check again, the menu bar watch and answers from your own AI plan. | 112 | 1.17 | "A licence adds every fix, Check again and the menu bar watch." |
| `PAID_LINE_NO_AI` | screens/Settings.tsx | A licence lets me fix things for you. It adds Check again and the menu bar watch. | 81 | 1.18 | new: no remote provider offered in this build |
| `LOCKED_FIX_TITLE` | screens/FindingDetail.tsx | I can do this for you in the full version | 41 | 1.10 | the inline "This fix is part of the full version" |
| `LOCKED_FIX_BODY` | screens/FindingDetail.tsx | A licence lets me make this change for you. It also adds Check again and the menu bar watch. | 92 | 1.21 | "Three fixes are free. A licence unlocks every fix, Check again and the menu bar watch." |
| `LOCKED_RECHECK_NOTE` | screens/FindingDetail.tsx | Checking one item again is in the full version. I check everything each time you open me. | 89 | 1.47 | "...You can rescan from the Overview." |
| `HIDDEN_FINDING_TITLE` | screens/FindingDetail.tsx | This item is in the full version | 32 | 1.29 | new |
| `HIDDEN_FINDING_BODY` | screens/FindingDetail.tsx | The free version shows urgent items in full. A licence shows every item and fixes what I can for you. | 101 | 1.40 | new |

Reused unchanged: `RESULT.unlock` "Unlock", `SHOW.button` "Show me where", `RESULT.noteShow`, `RESULT.doNow`, `RESULT.titleAside` as the working tree has it, the hidden lines (licensed only), `LicenceField`'s "Buy a licence" and `BUY_CAPTION`. Kept on purpose: `CHAT.lockHeadline` (the `lock` card kind draws nothing, cards.ts:120-121), `CHAT.noAi`, `CHAT.connectLine` and `CHAT.connectLink` (licensed only), every `EXPLAIN` line, `ACTIVITY.refuse.*` other than `full_version_recheck`, `CHAT.lines.tick` and the opening lines. No string names a price. No licence string says "every fix" or "most" (labels.test.ts checks it, 3.3). No string about a critical item says more than today's urgent lines, and no critical item carries an offer.

## 2. The contracts

### 2.1 Core: the feature and the tier predicates (lane A)

packages/core/src/ports/license-port.ts:32 becomes:

```ts
/**
 * What a licence unlocks; any valid licence unlocks every value (license/entitled.ts).
 * Planned, not a value yet: the malware features, under research (docs/design/DESIGN-TIERS.md, P1).
 */
export type Feature = "all_fixes" | "recheck" | "watch" | "remote_ai";
```

A new file, packages/core/src/license/tier.ts, exported from license/index.ts and index.ts:

```ts
/** F2 and F3: unlicensed, a failing rule is shown in full only when it is critical or in LEFT_ALONE (the full version adds no fix for those); every other status is always shown. */
export function shownInFull(finding: Pick<Finding, "ruleId" | "status" | "severity">, licensed: boolean): boolean;

/** The failing rules the free version shows only as a count, in report order. Empty when licensed. Never holds a critical or LEFT_ALONE rule. */
export function hiddenRuleIds(report: ScanReport, licensed: boolean): readonly RuleId[];

/** F4: On this Mac needs no licence; chatgpt, claude_plan, claude and ollama need remote_ai. */
export function providerEntitled(provider: Exclude<ExplainerId, "none">, licensed: boolean): boolean;
```

`licensed` is `state.status === "valid"`, which is `entitled(state, feature)` for every feature. `entitled` keeps "any valid licence unlocks every feature" (entitled.ts:8-12). Its comment lists the four values.

`LEFT_ALONE` is imported from guided/plan.ts:14, as entitled.ts does today. It holds nine ids: 005, 014, 017, 018, 024, 028, 031, 035, 036. Severity was set for scoring, so it cannot carry this line alone: 035 ("An app skipped the usual safety checks", tl-mac-035.ts:17-18) and 036 ("An extra file is added to every app you open", tl-mac-036.ts:15-20) are medium and are signs of bad software. Their route is the same in both versions, so hiding them would sell only their names (question 3).

On the dev machine `hiddenRuleIds(report, false)` is 002, 003, 010, 011, 022, 026, 029, 032. On fresh-install it is 002, 003, 026.

### 2.2 The Gate (lane A)

apps/desktop/src/app/gate.ts:5-15 becomes:

```ts
export interface Gate {
  readonly licensed: boolean;
  has(feature: Feature): boolean;
  /** hiddenRuleIds(report, licensed): the failing rules shown only as a count. Empty when licensed or before a report. */
  readonly hidden: readonly RuleId[];
  /** True when ruleId is in hidden. */
  isHidden(ruleId: RuleId): boolean;
  /** true while the menu bar watch is part of the full version the person does not hold. */
  readonly watchLocked: boolean;
}
```

What goes:

- `freeFixes`. Readers: gate.ts:23, 28; landing.ts:52 (B); SetAside.tsx:34 (A); App.test.ts:531 (B); gate.test.ts:152, screens.test.ts:779-780 and 1807 (A).
- `fixLocked`. Unlicensed, no in-app fix is offered, review included, so the answer no longer depends on the finding. Its reader in the app, FindingDetail.tsx:141, asks `gate.has("all_fixes")`. gate.test.ts:51-64 reads it too (A).
- `explainLocked`. No app code reads it (gate.ts:11-12); gate.test.ts:73 does (A). The AI rule is `has("remote_ai")` (2.7).
- gate.test.ts:5 and 43 read `freeFixRuleIds` (2.8). Lane A edits every gate.test.ts and screens.test.ts reader above in step 4, with the new shape.

The one unlicensed fix id: 017's Undo card sends `TL-MAC-017` with `{ kind: "revert" }` (FindingDetail.tsx:218-219). It is drawn whenever the app set the policy (`setByApp`), licensed or not (1.5).

`watchActive` (gate.ts:18-20) is unchanged.

A new file, apps/desktop/src/app/gate.testing.ts:

```ts
/** A Gate for tests, built by buildGate so it follows the shape; licensed with a fixed valid key, or none. */
export function stubGate(licensed: boolean, report?: ScanReport | null): Gate;
```

About 35 test files build a Gate literal today (CheckUpPanel.test.tsx:62, screens.test.ts:73, useChat.test.tsx:101 and the rest; `grep -rn explainLocked apps/desktop/src`). Each moves to `stubGate` before the shape changes (3.4, step 2).

### 2.3 The guided plan (lane B, packages/core/src/guided/plan.ts)

```ts
export interface GuidedGate {
  readonly licensed: boolean;
}

export interface GuidedPlan {
  readonly reportId: string;
  readonly steps: readonly GuidedStep[];
  readonly leftAlone: readonly RuleId[];
  readonly worthALook: readonly RuleId[];
  readonly technical: readonly RuleId[];
  readonly later: readonly RuleId[];
  /** Eligible rules held for the full version: unlicensed, every eligible rule that is not critical. Empty when licensed. */
  readonly locked: readonly RuleId[];
  /** Eligible rules with no step, fixed by hand: a manual rule, or, unlicensed, a critical in-app rule with no Settings pane. Each is a row that opens its steps. */
  readonly manual: readonly RuleId[];
  /** hiddenRuleIds(report, licensed): locked plus every set-aside rule that is neither critical nor in LEFT_ALONE. Empty when licensed. */
  readonly hidden: readonly RuleId[];
  readonly accepted: readonly RuleId[];
  readonly unreadable: number;
}
```

`GuidedPlan.freeFixes` goes (plan.ts:43-44, 204). `GuidedGate.freeFixes` goes (plan.ts:57-60).

`buildGuidedPlan`, unlicensed:

1. Buckets as today, with one guard: a critical rule is never put in `technical`. No developer rule is critical today, so nothing moves. The guard keeps F2 true if one is added.
2. `unlocked` is the eligible critical rows. `locked` is every other eligible row.
3. Steps from `unlocked` in "yourself" mode. No batch step and no fix step, ever. Each row by points, restart rows last, as `planSteps` orders deep links today (plan.ts:161-168):
   - `deep_link`: today's `showStep(rule, apply.pane, apply.watch, apply.watchEvery * 1000)`.
   - `in_app` with `fix.settingsPane`: `showStep(rule, settingsPane, apply.recheck, WATCH_EVERY_MS)`, the shape of `convertedShowStep` (plan.ts:222-239).
   - `in_app` with no pane, and `manual`: no step. The id goes to `manual`.
4. The permission step as today. The paywall step when `locked` is not empty, as today.
5. `hidden = hiddenRuleIds(report, false)`.

Licensed: steps as today (`planSteps`, plan.ts:145-170). An eligible `manual` rule goes to `manual`. None exists today: every manual rule is in `LEFT_ALONE` (plan.ts:14). Without this list such a rule would fall out of both `toFix` and `setAside`. `hidden` is empty.

Dev machine, unlicensed: steps `show:TL-MAC-001`, `permission:full_disk_access`, `paywall`. Locked 002, 003, 010, 011, 022, 026, 032. Manual empty. Hidden 8 ids (the locked seven and 029). Licensed: unchanged (plan.test.ts:47-58).

```ts
/** The given eligible rules planned by the same ordering, in the gate's mode: after a key (unlock) or for "Do it now" (bringBack). */
export function planLocked(report: ScanReport, ruleIds: readonly RuleId[], gate: GuidedGate, profile: ExplainerProfile, memory: GuidedMemory, now: string): readonly GuidedStep[];
```

The frozen free set goes. It stopped the top three from drifting. A severity rule cannot drift, and the freeze would lock a critical that starts failing mid-check-up, which breaks F2. Every rebuild takes the live gate:

- landing.ts:52 `landed()` and landing.ts:79 `rebuilt()` pass `{ licensed: gate.licensed }`.
- guided/plan.ts:110 `mergePlan` drops `freeFixes: old.freeFixes` and the sentence at line 75.
- guided/core.ts:52 `finalPlan` passes `{ licensed }`.
- checkup/tally.ts:16 `liveTally` passes `{ licensed }`. It also adds `fresh.manual` to `eligible` and sets `manual: fresh.manual.filter((id) => !away.has(id))` on the rebuilt plan (tally.ts:17-31). Today `eligible` holds only `fresh.locked` and the step ids, so a by-hand item left alone this check-up would stay in `manual`, and in `toFix`, while the person sees it left alone.
- screens/SetAside.tsx:34 `expertTally` passes `{ licensed }`.
- `planLocked` gains the `gate` argument. Its callers: guided/chat-bridge.ts:270 (`unlock`, `{ licensed: true }`) and 287 (`bringBack`, `core.deps.gate`), and packages/core/test/guided/plan-memory.test.ts:124 and 131 (`{ licensed: true }`). All lane B, edited in step 3.

After a key, a critical that was planned as a converted show step keeps that step for this check-up. The next check-up plans it as an in-app fix (section 7, question 8).

`nextAction` (next.ts:53-80) is unchanged. Its one reader is the watch window (App.tsx:331), which is paid.

### 2.4 The tally and its invariant (lane B, packages/core/src/guided/tally.ts)

```ts
export interface Tally {
  /** The panel's rows in the panel's order: the step rules and the manual rules most severe first, then the locked rules the same way. */
  readonly toFix: readonly RuleId[];
  readonly setAside: Readonly<Record<SetAsideReason, readonly RuleId[]>>;
  readonly failing: readonly RuleId[];
  readonly capHeldBy: readonly RuleId[];
  /** The toFix and setAside ids drawn only as a count: plan.hidden that still fail. Empty when licensed. */
  readonly hidden: readonly RuleId[];
}

/** The ids a surface draws by name, order kept. */
export function drawnIds(ids: readonly RuleId[], tally: Tally): RuleId[];

/** How many of the ids are drawn only as a count. */
export function hiddenCount(ids: readonly RuleId[], tally: Tally): number;
```

`tallyOf(plan, report)` keeps its signature. It reads `plan.manual` into the open ids and `plan.hidden` into `hidden`. The Tally literal at checkup/rows.test.ts:80-85 gains `hidden: []` in step 3, when the field becomes required.

The invariant, checked over every macOS fixture, licensed and not, with empty memory and with the put-off, accepted and reminder memories of tally.test.ts:

- `toFix` plus every `setAside` group equals `failing`, and no id is in two of them (today's rule, tally.ts:10-13).
- `hidden` is a subset of `failing` and holds no critical rule and no `LEFT_ALONE` rule.
- Licensed, `hidden` is empty.
- On the panel, drawn rows plus `hiddenCount(toFix)` equals `toFix.length`, the band's number.
- Every critical failing rule is drawn by name on the Full check-up.
- Every failing `LEFT_ALONE` rule is drawn by name on the Full check-up.
- Unlicensed, a non-critical item for tech users is in `hidden`, and no surface draws the "hidden for your level" line. The home's set-aside count line and the Overview's Set aside count line give the same number.

### 2.5 The chat lists, the write-up and the model's context (lane B)

packages/core/src/chat/allowed.ts `buildAllowed` (allowed.ts:75-114):

- `plan.hidden` joins `barred`, so no hidden id reaches `fix`, `batch`, `show`, `explain` or `snooze`.
- `accept`, `remind` and `snoozed` also drop `plan.hidden` by an explicit filter. `barred` alone does not cover them: `accept` and `remind` append `...plan.later` after the barred filter has run (allowed.ts:103, 105), and `snoozed` is `plan.later` (allowed.ts:109). Without it, under the put-off memory, a free person who types "remind me about the firewall" gets a card naming 002.
- `details` is every result less `plan.hidden`. Today it is every result (allowed.ts:104), so `cardsFromRelated` (allowed.ts:131-152) can turn a hidden id into an open_details card with its headline.
- `whatIf` is every failing id less `plan.hidden`.
- `explain` adds `plan.manual`.
- `kinds` is unchanged. The fix kinds stay: their lists are empty for free, and `resultPrimary` returns early without `fix_batch` in `kinds` (controller.ts:1228), which would break "Show me where" on the panel.
- `GuidedGate` in `AllowedSource` is `{ licensed }`.

`lockedFor(plan, gate)` (allowed.ts:120-123) returns `gate.licensed ? [] : plan.hidden`.

packages/core/src/chat/recipe.ts: `LaterReason` gains `"by_hand"`. `laterFor` adds one entry per `plan.manual` id. Free on the dev machine: `run` empty, `later` 001 (`settings_link`) and 028 (`permission`), `locked` the seven ids.

packages/core/src/chat/writeup.ts:104-109: the to-do, later and left sections drop `plan.hidden`. The write-up uses the screens' split and states it as a fact about the list, with no sales line:

- After the to-do section: `ACTIVITY.writeUp.locked.todo` with n = the hidden ids among the undone items, which is `plan.locked` less the fixed ones and equals `hiddenCount(tally.toFix, tally)` on the panel. "7 more things to fix are not listed in the free version." on the dev machine.
- After the later and left sections: `ACTIVITY.writeUp.locked.aside` with n = the hidden ids those two sections dropped. None on the dev machine with empty memory.
- `WriteUpStrings` gains `locked: { readonly todo: { readonly one: string; readonly many: string }; readonly aside: { readonly one: string; readonly many: string } }`. Its callers: chat/controller.ts:154 (`WRITE_UP_STRINGS`) and packages/core/test/chat/writeup.test.ts:22. Both change in step 3, with the two copy strings.

packages/core/src/explainer/context.ts:79-120:

```ts
/** ...; a hidden rule (hiddenRuleIds) is left out of findings, and counts stay the report's real ones (F1). */
export function toExplainerContext(report: ScanReport, catalog: RuleCatalog, profile: ExplainerProfile, accepted?: readonly RuleId[], scope?: ModelScope | null, hidden?: readonly RuleId[]): ExplainerContext;
```

Its four callers pass `gate.hidden` or `plan.hidden`: app/container.ts:29-30 through App.tsx:202, landing.ts:43, useChat.ts:346, daily/useDailyBrief.ts:65. useDailyBrief does not read the context: it computes the ids itself from the report it reads (3.1). The free model then cannot name a hidden item in a reply, the plan reading or the daily paragraph (section 7, question 7). The UI fences stay: `details` above, and `SuggestedOrderBody` drops hidden ids (lane A).

Leaving the items out is not enough on its own. On the dev machine free sends `counts` with fail 10 and lists only 001 and 014 among the failing items, and nothing tells the model why. A plan reading, a daily paragraph or a chat answer could then say there is one problem, or guess at the rest. So `ExplainerContext` (packages/core/src/ports/explainer-port.ts:89-100) gains `readonly hidden?: number`, the count of hidden failing items; absent or 0 means none. Optional, so the schema fixture and every licensed context stay as they are. When it is above 0, `toExplainerContext` sets it and the on-device and remote instructions (explainer/on-device-prompt.ts, explainer/system-prompt.ts) gain one sentence: "{n} failing items are in the full version and not in this list. Never guess what they are; say they are in the full version." With `hidden` absent the frozen instructions stay byte for byte, so the watch fixture and the licensed prompts are unchanged.

### 2.6 The panel (lane B, apps/desktop/src/checkup)

- `ResultRow.locked` goes. `RowNote` gains `"steps"`: a by-hand row, drawn with no checkbox and the link `RESULT.showHow`, which opens the finding. guided/screens/HomeBar.tsx:29 (`view.rows.filter((r) => !r.locked)`) and rows.ts:111 (`primaryLabel`) drop the filter.
- `resultRows(ruleIds, recipe)` draws no locked rows (rows.ts:62-73). The `licensed` argument goes. Its callers outside rows.ts: chat/reduce.ts:214 (step 5), checkup/tally.test.ts:49 and 179, and checkup/derive.test.ts:151 (5.2).
- `withAddedRows(rows, toFix, hidden)` adds only the toFix ids that are neither drawn nor hidden (rows.ts:75-83). Without the `hidden` argument every hidden id would come back as an "added" row once `resultRows` stops drawing them.
- `resultSeed` keeps `document.locked` unlicensed (rows.ts:85-98) and leaves `by_hand` ids out of `tickedLater`.
- `drawnCount` (rows.ts:117-120) stays the band's fallback before a tally exists. It keeps counting `document.locked`, so the band says 8.
- `plainFixIds` is empty for free: the plan has no fix step.
- The result view's `locked: boolean` (derive.ts:366) becomes `lockedCount: number`: `hiddenCount(tally.toFix, tally)`, or `document.locked.length` without a tally. It gains `asideLockedCount`: the hidden ids among `later`, `accepted` and `leftAlone`.
- The closing draws `drawnIds(openIds, tally)` (derive.ts:319-321, 343) and gains `lockedCount = hiddenCount(openIds, tally)`.
- `AsideRow` gains `route: "pane" | "steps" | null`. `asideRows` (aside.ts:21-31) skips `tally.hidden`. `doNow` is set on a put-off row whose rule has a step for this person. A put-off by-hand row gets `route: "steps"` in place of "Do it now". A chosen critical row gets `route: "pane"` when the rule has a pane (`fix.settingsPane`, or the `deep_link` pane), else `"steps"`.
- One `UnlockLine` component draws the count line with "Unlock" and the licence field in place. ResultRows, ClosingBody and AsideRows use it. `chat.unlockOpen` keeps one field open at a time. ResultRows' focus effect (ResultRows.tsx:72-78) reads `lockedCount`.
- `ResultFoot` (CheckUpPanel.tsx:157-162): unlicensed with no drawn row, `PanelFoot` with one primary, "Full check-up", when a review or couldn't-check item exists, else no primary. With nothing ticked, the disabled label is `SHOW.button` while unlicensed and `BATCH.button` while licensed.
- The count line's alone form (`RESULT.lockedAlone`, `RESULT.lockedAloneOne`) is drawn only with no row above it, so n is the whole group: "All 7 are in the full version.", "It is in the full version."
- The opening (reduce.ts:176-184): unlicensed with no drawn row and `lockedCount` above 0, the second line is the alone form with "Unlock", in place of the tick line `primaryLabel([])` cannot give.
- `bringBack` (chat-bridge.ts:279-292) returns null unlicensed unless the rule is critical, then calls `planLocked` with `core.deps.gate`. `unlock()` (chat-bridge.ts:266-276) calls `planLocked` with `{ licensed: true }`, since it runs right after a valid key, and empties `plan.hidden` with `plan.locked`.
- landing.ts:64-68: a due reminder on a hidden rule is not said in the opening and is not cleared while unlicensed. It is said after a licence.

### 2.7 The AI rule

One predicate: `providerEntitled` (2.1). It is enforced in two places at run time: App.tsx, where the effective explainer is derived, and one Rust hold on the watch's model call (end of this section).

apps/desktop/src/settings/index.ts gains:

```ts
/** F4: the explainer the app uses. Unlicensed, any provider but On this Mac reads as On this Mac; other fields and the stored value are unchanged. The same object when nothing changes. */
export function effectiveExplainer(explainer: ExplainerSettings, licensed: boolean): ExplainerSettings;
```

`parseSettings` keeps the stored provider (settings/index.ts:123-140). F4 keeps it stored.

apps/desktop/src/app/context.ts:

```ts
/** settings.explainer is effectiveExplainer(stored, licensed): every AI surface reads it. */
readonly settings: AppSettings;
/** The explainer as stored: the person's choice, kept while unlicensed. Your AI and Developer mode read it. */
readonly storedExplainer: ExplainerSettings;
/** Merges a patch into the stored explainer and saves it; the one writer of the explainer. */
updateExplainer(patch: Partial<ExplainerSettings>): void;
/** Every other settings patch. */
updateSettings(patch: Partial<Omit<AppSettings, "explainer">>): void;
```

The narrower `updateSettings` lands last (3.4, step 8). Today three writers spread the context explainer: useAiConnect.ts:102, Settings.tsx:570-623 and YourAiSection.tsx:126. Over an effective context they would store "apple" over the person's ChatGPT.

App.tsx:

- main.tsx awaits `adapters.license.current()` before it mounts App, with a 3 s limit, and passes `{ state, read }` as an optional prop. App reads the licence after its first render today (App.tsx:250-255). Derived from that first `none`, a licensed ChatGPT user would flip from Apple to ChatGPT on every launch. The effect at App.tsx:429-442 would then delete last-brief.json, and useChat would reset the transcript.
  - A resolved read: `{ state, read: true }`. App's licence starts there and `licenseRead` starts true.
  - A rejected or timed-out read: `{ state: { status: "none" }, read: false }`. The session is free in the UI, but `licenseRead` stays false, so useWatch gets `licensed: null` and nothing is pushed to Rust (App.tsx:174, 340). This is today's rule. Without it, a transient `license_read` failure on a licensed Mac would push `licensed: false`; `set_profile` would make the watch inactive, and `settle_inactive` would delete watch.json with its baselines and HMAC key and remove the login item and the tray item (watch/mod.rs:1402-1404, 1417-1419). The next good launch would re-baseline from the Mac as it is then, so a change made in between would be learnt as normal.
  - With `read` false, or with no prop, App keeps today's `license.current()` call after mount, so the read can still land. A later valid read relabels (below).
  - The time limit stops a hung `license_read` from leaving the window blank.
- `settings` in context is `{ ...stored, explainer: effective }`, memoised on the stored explainer and `licensed`.
- `deps.createExplainer` and `deps.provider` (App.tsx:201, 211), `aiUsable` (262), `useAiAvailability` (260), `useDailyBrief` (444), `watchAiFor` (80-85) and the end-of-provider effect (429-442) read the effective explainer. `deps.toContext` passes `gate.hidden` through a ref, like `acceptedRef`.
- `useAiConnect` gets the stored settings, `licensed` and `updateExplainer`.

A licence change flips the effective provider. useChat.ts:447-466 resets the transcript on any provider change. The new rule: reset only when the stored provider changed too. When only the effective provider changed (a key pasted or removed), dispatch a new `provider_relabelled` action that sets `state.provider` and keeps every visible message. The warm effect (useChat.ts:529-535) already keys on the effective provider and warms the new one. The App effect ends a Claude chat process on removal through `chatProcessOff(last)`.

A relabel to a remote provider must not send the on-device turns. The next turn's history is `clampChatHistory(historyFor(messages), deps.provider())` (controller.ts:270), up to six earlier turns. They include words typed while About said "Nothing leaves this Mac. AI explanations are written here by Apple Intelligence." (labels.ts:423), and SECURITY-MODEL.md:345 promises the Connect screen says so "before anything is sent". So:

- Chat state gains `historyFrom: number`, the message index the model history starts at; 0 by default and after a reset.
- A relabel to a remote provider sets `historyFrom` to the current message count and lands `CHAT.lines.nowRemote` ("Answers now come from ChatGPT. What you ask leaves this Mac.") before the first remote call. `historyFor` reads from `historyFrom`.
- A relabel to On this Mac (a key removed) keeps `historyFrom`: nothing leaves the Mac.
- The other choice is to reset the transcript as today (question 17).

Second fences, for the Connect flow only:

- `AiConnectController` (scan/ai-connect.ts:54-81) gains `readonly locked: boolean`, true while unlicensed. `connectable` is false while locked, so the Explain panel's pitch (ExplainPanel.tsx:127) and "Change" (App.tsx:722) follow it. `INERT_CONNECT` has `locked: false`.
- `useAiConnect.start` and `signInAgain` start no job for `chatgpt` or `claude_plan` while locked.
- `finishDone("apple")` while locked, with a remote provider stored, writes `{ aiEnabled: true }` only and disconnects nothing. Today it disconnects the provider it replaces (useAiConnect.ts:99-100).
- `disconnect()` while locked clears the stored sign-in, then writes `{ provider: "apple" }`.
- `connectRows(offered, locked)` (ConnectScreen.tsx:22-24) marks the ChatGPT and Claude rows locked.

No check goes into the adapters (adapters/index.ts:100-121). `chatProcessOff` builds the previous provider's port to end it (useChat.ts:98-100). A refusal there would leave a Claude process running until its idle sweep.

The Rust hold (lane A, apps/desktop/src-tauri/src/watch). Rust's watch picks its model from watch-settings.json: `choose_judge` (watch/cycle.rs:1393-1433) reads the stored `settings.ai.provider` and, with none stored, takes the first available in the order ChatGPT, Claude plan, Apple. `watch::start` (watch/mod.rs:924-937) loads the stored `licensed` flag and runs a cycle at once when it says active, before the webview has read the licence. On the first launch of a build past `updatesUntil`, or of a build that revokes the key, that cycle runs as licensed and may call ChatGPT (`ai/chatgpt_watch.rs`) or start Claude Code. The change:

- `WatchStore` gains a per-process `gate_pushed` flag, set by `watch_set_profile`.
- `choose_judge` returns `None` until it is set. Probes and baselines still run, so nothing is deleted and no baseline is lost.
- A `--watch` launch still gets the push: the main window is created hidden (tauri.conf.json `"visible": false`, lib.rs:79), its webview mounts App, and App pushes once the licence is read. I read this from the config and did not run a `--watch` launch to confirm it; the lane A test should. A rejected read pushes nothing, so that process makes no model call, which is the safe side.
- Test: stored `licensed: true`, ChatGPT available, no push yet; the first cycle makes no model call.

### 2.8 What happens to freeFixRuleIds and FREE_FIX_COUNT

Both go, with the `LEFT_ALONE` import (entitled.ts:3, 6, 20-29). Every reader:

| reader | lane | change |
|---|---|---|
| packages/core/src/license/index.ts:2, index.ts:93 | A | drop the exports |
| apps/desktop/src/app/gate.ts:2, 23 | A | `hiddenRuleIds` |
| apps/desktop/src/adapters/test-fixtures.ts:13, 145 | A | `{ licensed: true }` |
| apps/desktop/src/adapters/demo-chat.test.ts:2, 15 | A | `{ licensed: true }` |
| apps/desktop/src/app/gate.test.ts:5, 43 (and the `gate.freeFixes`, `fixLocked` and `explainLocked` readers at 51-73 and 152, 2.2) | A | `hiddenRuleIds`; edited in step 4 |
| apps/desktop/src/screens/screens.test.ts:779-780, 1807 (`gate.freeFixes`) | A | `gate.hidden`; edited in step 4 |
| packages/core/test/license/entitled.test.ts | A | the free-set cases go; tier.test.ts covers the new rule |
| apps/desktop/src/chat/testing.ts:2, 23, 27 | B | `{ licensed }` |
| apps/desktop/src/checkup/tally.test.ts, guided/plan.test.ts, guided/screens/Home.test.tsx | B | `{ licensed }` |
| packages/core/test/guided/{plan,plan-memory,next,reminders,tally}.test.ts, test/chat/{allowed,validate,recipe,writeup}.test.ts | B | `{ licensed }` |
| packages/core/test/explainer/remote.test.ts:47, 95 | B | `{ licensed: true }` |

`GuidedPlan.freeFixes` readers: chat-bridge.ts:283, core.ts:52, landing.ts:79, guided/plan.ts:110, checkup/tally.ts:16, useChat.ts:228, controller.ts:287, useGuided.test.ts:45, and the test stubs that pass `plan.freeFixes` (useChat.recipe.test.tsx:51, ChatLive.test.tsx:53, useChat.test.tsx:101, 945). All are lane B but one. screens.test.ts:1604 (lane A) builds a full GuidedPlan literal with `freeFixes: []`. apps/desktop/tsconfig.json includes src, so tests are typechecked, and that literal would fail `tsc --noEmit` once step 3 adds the required `manual` and `hidden`. Lane A adds `manual: [], hidden: []` to it in step 2; extra keys are legal there because `plan` is a variable passed on, not a fresh literal. Lane A drops `freeFixes: []` in step 9.

guided/testing.ts:92 calls `buildGate`, not `freeFixRuleIds`; it needs no change here.

## 3. The change list by lane

### 3.1 Lane A

- packages/core/src/ports/license-port.ts: `remote_ai` and the malware comment (2.1).
- packages/core/src/license/tier.ts (new), index.ts, entitled.ts: 2.1 and 2.8.
- apps/desktop/src/app/gate.ts: 2.2. gate.testing.ts (new): `stubGate`.
- apps/desktop/src-tauri/src/watch (mod.rs, cycle.rs, the `watch_set_profile` command): the `gate_pushed` hold and its test (2.7). The one Rust change.
- apps/desktop/src/screens/FindingDetail.tsx: the hidden page; the fix card always drawn with `inApp={gate.has("all_fixes")}`; the offer under it for a non-critical in-app rule while unlicensed, never on a critical one; the 017 Undo card drawn licensed or not; `LOCKED_FIX_TITLE`, `LOCKED_FIX_BODY`, `LOCKED_RECHECK_NOTE`, `HIDDEN_FINDING_TITLE`, `HIDDEN_FINDING_BODY`. With `inApp` false, opening the pane of an in-app rule starts the watch with `{ sections: apply.recheck, everyMs: WATCH_EVERY_MS }`, since `startWatch` without a spec returns early for in-app rules (useFix.ts:215).
- apps/desktop/src/components/FixCard.tsx: prop `inApp?: boolean`, default true. False: no apply button, no password caption (FixCard.tsx:237-269). An in-app rule with a pane leads with "Open System Settings", like the `noBindable` branch (FixCard.tsx:232-236). The manual route is drawn unfolded, not under `<details>` (FixCard.tsx:194-207).
- apps/desktop/src/components/FindingCard.tsx: `costKeyFor(finding, inApp)`. An in-app rule reads "Open System Settings" with a pane, else "Steps", while `inApp` is false.
- apps/desktop/src/components/AiCard.tsx:75: the comment says remote AI needs a licence (2026-10-20).
- apps/desktop/src/screens/Overview.tsx: To fix and Set aside draw `drawnIds` and one count line each; the first holds "Unlock"; tiles unchanged; `SuggestedOrderBody` takes `hidden` and drops those ids from all three lists; the AI card only when a failing item is visible.
- apps/desktop/src/screens/Findings.tsx: the same, with filter-aware counts and `nothingMatches` reading them.
- apps/desktop/src/screens/SetAside.tsx:34: `{ licensed }`.
- apps/desktop/src/screens/Settings.tsx: `FREE_LINE`, `PAID_LINE` or `PAID_LINE_NO_AI` by `ai_connect_offered`, and `CONNECT.billed` under it when a provider is offered; DeveloperSection reads `storedExplainer` and writes `updateExplainer`. `setEnabled` (Settings.tsx:568-572) becomes one `updateSettings({ developer })` and one `updateExplainer({ provider: "apple" })`.
- apps/desktop/src/screens/YourAiSection.tsx: the `storedFree` line; Disconnect keyed on the stored provider; the switch through `updateExplainer`. Showing Disconnect reads the stored provider, not the probed state, since the probe is now Apple's.
- apps/desktop/src/daily/DailyCard.tsx:60-71: `openLine` names the first drawn toFix id. With no drawn toFix id and a hidden one, it is `DAILY.stillOpenCount` with n = `hiddenCount(tally.toFix, tally)`, so it equals the band (7 on the dev machine once 001 is fixed; `tally.hidden.length` would say 8). With no toFix item and only hidden items put off, `openLine` returns null. The put-off line names the first drawn later id.
- apps/desktop/src/daily/useDailyBrief.ts: the hook does not read the context. It takes `DailyBriefDeps { scan, adapters, settings, memory }` (useDailyBrief.ts:16-31) from App.tsx:444. Step 4 adds an optional `licensed?: boolean` to `DailyBriefDeps`; the hook computes `hiddenRuleIds(report, licensed ?? true)` itself and passes it at :65, so the ids always match the report it reads. Optional, so the tree compiles until lane B passes it in step 6.
- packages/core/src/daily/reading.ts:42-43 and the `DAILY` region of copy.ts: `clause.checkedFree` while unlicensed (1.8). reading.ts takes the licence as a new input.
- apps/desktop/src/adapters/demo.ts:60-71: `filevault-on` in `DemoFixture`, `DEMO_FIXTURES` and `DEMO_FIXTURE_NAMES`, so the harness can open it.
- apps/desktop/src/styles/screens.css and components.css: the count lines and FixCard's unfolded steps.
- Tests: section 5.

### 3.2 Lane B

- packages/core/src/guided/plan.ts, tally.ts, index.ts: 2.3 and 2.4.
- packages/core/src/chat/allowed.ts, recipe.ts, writeup.ts: 2.5.
- packages/core/src/explainer/context.ts: the `hidden` parameter and the `hidden` count. ports/explainer-port.ts: the optional `hidden` field. explainer/on-device-prompt.ts and system-prompt.ts: the sentence added when `hidden` is above 0 (2.5).
- packages/core/src/fixtures/filevault-on.ts (new) and fixtures/index.ts: `FILEVAULT_ON`, the dev machine with `diskEncryption` on, derived like unsigned-build.ts. It joins `FIXTURES`, so the 2.4 invariant runs over it.
- apps/desktop/src/guided/landing.ts, core.ts, plan.ts, chat-bridge.ts: 2.3 and 2.6.
- apps/desktop/src/checkup/rows.ts, derive.ts, aside.ts, tally.ts, usePanelExtra.ts, ResultRows.tsx, AsideRows.tsx, ClosingBody.tsx, CheckUpPanel.tsx: 2.6. usePanelExtra.ts:24-29 keeps passing the locked ids; derive filters them through the tally. tally.ts also takes the `manual` fix of 2.3.
- apps/desktop/src/guided/screens/HomeBar.tsx:29: drops the `!r.locked` filter (step 5).
- apps/desktop/src/styles/panel.css: the `.row-locked` rules go (panel.css:468-490, 678); styles for `UnlockLine` and the "Show me how" row link.
- apps/desktop/src/chat/controller.ts: `callFor` with `{ licensed }` (287); `tickAll` (1270-1281) uses the `{button}` forms or `doItFree`; a guard on `fix_rule`, `fix_batch`, `fix_recipe` and the batch path of `resultPrimary` answers `doItFree` while unlicensed, and on a critical rule lands its show card or "Show me how" link with it; WRITE_UP_STRINGS gains `locked`; the `show_list` branch with no row answers `CHAT.listLocked` when `hiddenCount(tally.toFix, tally)` is above 0 (1004-1008); `what_is_urgent` with no step answers `CHAT.urgentNone` (961-964); `refuseNoAi` (719) picks the unlicensed line of 1.3.
- apps/desktop/src/chat/ChatFoot.tsx:27-33: no connect line while `connect.locked` holds and this Mac cannot run Apple Intelligence.
- apps/desktop/src/chat/useChat.ts: `buildAllowed` with `{ licensed }` (228); `hidden` into the context (346); the relabel rule (447-466) and `historyFrom`. `licensedMeta` (490) is passed but `opened()` never draws it (reduce.ts:200-234); drop the field, with its type at chat/state.ts:253 and `licensedMeta: null` in `openedAction` at chat/testing.ts:61.
- apps/desktop/src/chat/reduce.ts: the `provider_relabelled` action and `historyFrom`; the opening's alone line (2.6). reduce.ts:214 calls `resultRows` without the `licensed` argument (step 5). The tick line already names `primaryLabel` of the drawn rows.
- apps/desktop/src/chat/state.ts: the action type and `historyFrom`.
- apps/desktop/src/settings/index.ts: `effectiveExplainer`.
- apps/desktop/src/main.tsx, App.tsx, app/context.ts, app/container.ts, app/testing.ts: 2.7. testing.ts gains `storedExplainer`, `updateExplainer` and the connect `locked` flag. App.tsx:444 passes `licensed: gate.licensed` and the effective settings to `useDailyBrief` (step 6).
- apps/desktop/src/scan/ai-connect.ts, useAiConnect.ts, apps/desktop/src/guided/ConnectScreen.tsx: 2.7 and 1.7; the plan slot keyed per row; the note and `CONNECT.billed` by `offered`.
- apps/desktop/src/guided/copy.ts `STOPPED.button`: "Start again".
- apps/desktop/src/guided/ExplainPanel.tsx: no change. It reads the context provider and `connect.connectable` (ExplainPanel.tsx:109, 127).
- Tests: section 5.

### 3.3 Shared regions

- apps/desktop/src/guided/copy.ts: `FIRST_RUN`, `STOPPED`, `RESULT`, `CHAT`, `ACTIVITY` and `CONNECT` regions are lane B; the `DAILY` region is lane A. The strings are in 1.11. I assumed `STOPPED` and `ACTIVITY` are lane B since the panel and the chat read them; the file does not mark them.
- apps/desktop/src/app/labels.ts: `YOUR_AI.storedFree`, lane A.
- apps/desktop/src/app/labels.test.ts: lane A re-pins `PAID_LINE`, `LOCKED_FIX_BODY`, `LOCKED_RECHECK_NOTE` (labels.test.ts:103-106) and adds `PAID_LINE_NO_AI`, `LOCKED_FIX_TITLE`, `HIDDEN_FINDING_TITLE` and `HIDDEN_FINDING_BODY` to `SCREEN_CONSTANTS`. A new check: no licence string (`FREE_LINE`, `PAID_LINE`, `PAID_LINE_NO_AI`, `LOCKED_FIX_BODY`, `HIDDEN_FINDING_BODY`) contains "every fix" or "most".
- apps/desktop/src/guided/copy.test.ts (lane B): re-pin `FIRST_RUN.body` at :69 and :465; re-pin `CHAT.lines.ticked` and `CHAT.lines.tickedAlready` at :527-528 to the `{button}` templates; substitute `SHOW.button` and `BATCH.button` into both before the counter at :498 measures them, so it does not score the literal "{button}". Add the new CHAT lines of 1.11 to that counter list and raise its length check.
- apps/desktop/qa/harness.ts: each lane its own walk (section 5).
- readme.md, docs/TASKS.md, docs/archive/QA-HISTORY.md: section 6.

### 3.4 Order of work

Each step compiles. Each lane keeps its own tests green. When a step changes behaviour that a test in the other lane pins, the author tells the other session, which re-pins it in its next step. Behaviour is only consistent after step 7, so no build between steps 3 and 7 goes to the maintainer.

1. A: `remote_ai`, tier.ts and its exports, tier.test.ts, the entitled matrix. Additive.
2. A: gate.testing.ts. Then A moves its Gate literals to `stubGate`, and B moves its own, in separate commits. A also adds `manual: [], hidden: []` to the GuidedPlan literal at screens.test.ts:1604 (2.8).
3. B: core plan, tally, allowed, recipe, writeup and context (2.3 to 2.5), the `filevault-on` fixture, with `GuidedGate.freeFixes` kept optional and ignored for now. `GuidedPlan.freeFixes` goes with all its lane B readers in the same commit. landing.ts:52 and App.test.ts:531 stop reading `gate.freeFixes` here, since step 4 removes it. SetAside.tsx:34 still compiles because the field is optional. The same commit updates every caller of the three core contracts it changes, or the step does not compile:
   - `planLocked` gains `gate`: guided/chat-bridge.ts:270 and 287; packages/core/test/guided/plan-memory.test.ts:124 and 131.
   - `WriteUpStrings.locked` is required: chat/controller.ts:154 (`WRITE_UP_STRINGS`, with the two `ACTIVITY.writeUp.locked` strings landing here) and packages/core/test/chat/writeup.test.ts:22.
   - `Tally.hidden` is required: the literal at checkup/rows.test.ts:80-85.
4. A: the Gate's new shape. `freeFixes`, `fixLocked` and `explainLocked` go, with their gate.test.ts and screens.test.ts readers (2.2); nothing outside lane A reads them after steps 2 and 3. Then FindingDetail, FixCard, FindingCard, Overview, Findings, SetAside, DailyCard, useDailyBrief (the optional `licensed` dep), reading.ts, the `DAILY` copy, the demo fixture and the Rust hold.
5. B: the panel and the chat (2.6), the `FIRST_RUN`, `STOPPED`, `RESULT`, `CHAT` and `ACTIVITY` copy. HomeBar.tsx:29 and reduce.ts:214 change here with `ResultRow.locked` and the `licensed` argument of `resultRows`.
6. B: the AI rule (2.7): `effectiveExplainer`, main.tsx, App.tsx, the context fields, the relabel and `historyFrom`, Connect and its copy. App.tsx:444 passes `licensed` to `useDailyBrief`. `updateSettings` still takes `explainer`.
7. A: YourAiSection, DeveloperSection, the Settings lines, `YOUR_AI.storedFree`, the AiCard comment.
8. B: `updateSettings` narrows to `Omit<AppSettings, "explainer">`.
9. Both: drop `freeFixes:` from the remaining literals (2.8), lane by lane, screens.test.ts:1604 included. Then B removes `GuidedGate.freeFixes`. Then A removes `freeFixRuleIds`, `FREE_FIX_COUNT` and their exports.
10. Both: harness regions and shots, copy pins, docs, TASKS row 49, the QA-REPORT entry.

Release gate. No build with these tiers goes to users until the aboxho site reads EUR 39 and the new free list in index.html, buy.html, download.html, faq.html, terms.html and refund.html, and the Creem product price is EUR 39. "Buy a licence" opens taloslabs.si/shop; until then the site sells "three fixes", "Connecting is free" and EUR 24, which the app no longer gives. TASKS row 49 carries the same gate (section 6).

## 4. Migration

A free person who connected ChatGPT or Claude earlier. Nobody has bought, so this is every user but the maintainer.

- The stored provider stays in localStorage. The ChatGPT token stays in the Keychain. The Claude sign-in stays in the Talos-owned Claude config.
- From the first launch on the new build, every surface reads On this Mac. With Apple Intelligence available, explanations and answers come from it. Without it there is no AI, the chat answers its typed forms, and a typed question gets "I answer with ChatGPT again once you have a licence." (1.3).
- Settings > Your AI shows the one line of 1.6.
- No ChatGPT or Claude process starts, and no connection opens. The webview holds this through the effective explainer; the Rust hold (2.7) covers the watch's first cycle on a build where a key has just turned invalid.
- A plan reading or daily paragraph that ChatGPT wrote stays in last-brief.json. It is never served: a stored brief is served only when its provider equals `deps.provider()` (useScan.ts:494, 500), which reads "apple". The next Apple reading replaces it.
- The chat transcript lives in memory only (chat/store.ts:12-25). Nothing to migrate.
- The watch is already inactive without a licence. No change.

the maintainer's own licence:

- The key issued on 2026-10-17 (TASKS rows 14 and 19) stays valid. `entitled` ignores the feature (entitled.ts:9-12), so it unlocks `remote_ai` too. The payload carries no feature list and no price (license-port.ts:4-16).
- No reissue. the maintainer's Mac sees the new copy and nothing else.

Stored guided memory (`localStorage["talos.guided"]`, packages/core/src/guided/memory.ts:6-22):

- It holds ids and dates only. The frozen free set was never stored; it lived on the in-memory plan. No version bump and no migration code.
- A put-off, chosen or waiting entry on a non-critical rule, from an earlier licence or from the old free three (002 and 010 on the dev machine), stays. In free it is a set-aside item drawn only as a count.
- A due reminder on a hidden rule is not said and not cleared while unlicensed (2.6).
- `laterCount`, `pendingRestart`, `permissionAskedAt` and `aiAskedAt` are unchanged. The "since last time" line counts only, so `pendingRestart` names nothing.

## 5. Tests and harness shots

### 5.1 Lane A

- packages/core/test/license/tier.test.ts (new): `shownInFull` over every status and severity, licensed and not, and true for every failing `LEFT_ALONE` id (035 and 036 among them); `hiddenRuleIds` on dev-machine (the 8 ids), fresh-install (002, 003, 026) and filevault-on (the same 8 as dev-machine), and empty when licensed; `providerEntitled` over the five providers.
- packages/core/test/license/entitled.test.ts: `remote_ai` in the matrix (entitled.test.ts:11). The free-set cases (36-74) go in step 9.
- apps/desktop/src/app/gate.test.ts: `hidden` on the dev machine; `has("remote_ai")` false unlicensed; 001 shows "Open System Settings" and no apply button; 025 shows "Open System Settings", unfolded steps and the offer; 017 shows unfolded steps and the offer; unlicensed, 017's Undo card is drawn when the app set the policy and calls `previewFix` with `{ kind: "revert" }`; a critical in-app rule (synthetic) shows no offer; 022 draws the hidden page; Overview draws one To fix row and "7 more things to fix in the full version.", and under Set aside 014 by name and "1 more in the full version."; Overview on filevault-on draws no To fix row and "All 7 are in the full version."; Findings with "High" draws "All 3 are in the full version.". The `explainLocked` case goes. Today's cases at 36-74, 76-81, 92-120 and 145-161 are replaced, and the readers at 5, 43, 51-73 and 152 move with them (2.2).
- apps/desktop/src/components/FixCard.test.ts: `inApp` false over an in-app rule with a pane, one without, a deep link and a manual rule.
- apps/desktop/src/components/FindingCard.test.ts: the cost word with `inApp` false.
- apps/desktop/src/screens/screens.test.ts: re-pin `FREE_LINE`, `PAID_LINE` and `LOCKED_FIX_BODY` (790, 938-949, 1143); `PAID_LINE_NO_AI` and the billing line for each `offered` combination; reverse "explains every rule when the AI is connected, free or paid" (776-797): with `claude_plan` stored and no licence the port built is Apple's; the readers of `gate.freeFixes` at 779-780 and 1807 move to `gate.hidden`; the GuidedPlan literal at 1604 (2.8); the Your AI line for each stored remote provider; the switch keeps the stored provider; Developer mode writes the stored provider; `SuggestedOrderBody` drops hidden ids.
- apps/desktop/src/daily/DailyCard.test.tsx: `openLine` free with 001 failing; with 001 passing, where n equals the band (7, not `tally.hidden.length`); with only hidden items put off, null.
- packages/core/test/daily (the reading tests): unlicensed, day two with no cycle reads "I read it when you opened me."; licensed with the watch off keeps "The watch didn't run.".
- apps/desktop/src-tauri/src/watch: stored `licensed: true`, ChatGPT available, no `watch_set_profile` yet; the first cycle makes no model call and still writes its baseline.
- Gate stubs in lane A files: `stubGate`.

### 5.2 Lane B

- packages/core/test/guided/plan.test.ts: unlicensed dev-machine steps `show:TL-MAC-001`, `permission:full_disk_access`, `paywall`; locked 002, 003, 010, 011, 022, 026, 032; hidden 8 ids; manual empty. Licensed unchanged. filevault-on: no show step, locked the same seven.
- packages/core/test/guided/plan-free.test.ts (new): mocks the catalogue module so 002 (in-app, pane `firewall`) and 011 (in-app, no pane) read as critical. Unlicensed: 002 is a show step on `firewall` watching `apply.recheck` every `WATCH_EVERY_MS`; 011 is in `manual` and in `toFix`; no batch or fix step; a critical that starts failing after landing is a step on the rebuild; `liveTally` with 011 left alone this check-up moves it out of `manual` and `toFix`. A critical developer rule is never `technical`. The doItFree refusal on 002 lands its show card, and on 011 the "Show me how" link.
- packages/core/test/guided/plan-memory.test.ts (14-15, 144-155) and tally.test.ts (121-182): the freeze cases ("never unlocks a new rule") are replaced by the mid-check-up case; the invariant of 2.4 over every fixture (filevault-on included) and memory, licensed and not. plan-memory.test.ts:124 and 131 pass the `planLocked` gate in step 3.
- packages/core/test/chat/allowed.test.ts (201-207): free `fix` and `batch` empty, `show` is 001, `details` and `whatIf` hold no hidden id, `lockedFor` is `plan.hidden`. A free put-off case (the `ALL_PUT_OFF` memory): no hidden id in `accept`, `remind` or `snoozed`.
- packages/core/test/chat/validate.test.ts (25-32, 105-115, 186-203): a reply naming a hidden id lands no card through `cardsFromRelated`.
- packages/core/test/chat/recipe.test.ts (126-133), writeup.test.ts, next.test.ts (15, 37-50): re-pin. writeup.test.ts: the two `locked` lines with the screens' split, and no "full version" in a write-up. A test for `toExplainerContext` with `hidden`: the findings drop, the counts stay, `hidden` is the count; the prompt sentence is added only when it is above 0, and the frozen instructions are unchanged without it. On the free dev machine, the demo explainer's plan reading never says "only" or "one problem" and names no hidden headline.
- apps/desktop/src/checkup/rows.test.ts (36, and the Tally literal at 80-85), derive.test.ts (151), aside.test.ts, tally.test.ts (49, 86, 179), CheckUpPanel.test.tsx (198, 250, 459): one critical row, no locked row, the count line; the alone form "All {n} are in the full version."; the closing; a chosen critical row's link; "Do it now" only on a critical row; 014 drawn under Set aside; no hidden-for-level line unlicensed; the disabled "Show me where"; on filevault-on, no row and the primary "Full check-up". The `resultRows` calls at tally.test.ts:49, 179 and derive.test.ts:151 drop the `licensed` argument.
- apps/desktop/src/guided/screens/Home.test.tsx:182-192: unlicensed, no `.row-locked`, one drawn row, and a band and folded bar that read `tally.toFix.length` (8), not the drawn rows. The `{ licensed }` literal at :199 as before.
- apps/desktop/src/guided/plan.test.ts (38), useGuided.chat.test.ts (128, 224), landing.test.ts: no freeze; the free walk has no fix; `bringBack` allows a critical only; a due reminder on a hidden rule is not said; after a licence removal, a tap on a critical in-app rule's landed card (synthetic) refuses and lands its free route.
- apps/desktop/src/chat/useChat.recipe.test.tsx (256, 327, 542, 565), useChat.test.tsx (547, 565, 1352), chips.test.ts (45), state.test.ts (56, 971, 993): no fix card and no batch free; the tick and ticked lines name "Show me where"; the new count copy; unlock with ChatGPT stored keeps the visible transcript and the result card. useChat.test.tsx also: on-device turns, then a key pasted with ChatGPT stored, and the first remote ChatInput has empty history and follows the `nowRemote` line; "show the list" on filevault-on answers `CHAT.listLocked`; "What is urgent?" with no urgent step answers `CHAT.urgentNone`; the three unlicensed no-AI lines and their links; no ChatFoot connect line unlicensed on a Mac that cannot run Apple Intelligence.
- apps/desktop/src/settings/index.test.ts: `effectiveExplainer` for the five providers, licensed and not, and identity kept.
- apps/desktop/src/scan/useAiConnect.test.ts: `start` refused while locked; "Use this Mac" keeps the stored provider and sign-in; Disconnect while locked writes "apple".
- apps/desktop/src/guided/ConnectScreen.test.tsx: the locked rows with their plan names, the note, the billing line, Unlock, the default row; one case per `offered` combination, and no note and no Unlock with neither offered.
- apps/desktop/src/app/App.test.ts (163, 530): boot unlicensed with ChatGPT stored builds the Apple port; a licensed launch does not clear last-brief.json. Also:
  - :122-124 `boot()` renders App with no prop, which keeps today's read after mount, so :174 (`license.current` called) and :466-489 ("nothing when it rejects") stay as pinned. A new case mounts App with `{ state: none, read: false }` and asserts `watch.setProfile` is never called with `licensed: false`. A main.tsx case: a read that hangs past 3 s mounts as a rejected read.
  - :349 starts on an unlicensed Claude API key and clicks the ChatGPT radio; the effective provider stays apple, so `briefs.clear` and `off` are never called. Boot it with a valid licence.
  - :452 expects `watch.setProfile` with `{ enabled: false, provider: null }`; `watchAiFor` over the effective explainer gives `{ enabled: true, provider: "apple" }`. Re-pin it.
- Gate stubs in lane B files: `stubGate`.

### 5.3 Harness shots (apps/desktop/qa/harness.ts)

Lane A's walk:

- `finding-free-dev-machine` (307-310): opens "Your disk is not locked"; asserts "How to fix it", "Open System Settings" and no apply button.
- `finding-locked-dev-machine` (311-316) becomes `finding-review-free`: opens "Some apps open when you log in"; asserts "Open System Settings", the unfolded steps and the region "I can do this for you in the full version".
- `finding-hidden` (new): goes to `#finding/TL-MAC-022` unlicensed; asserts "This item is in the full version" and one licence field.
- `lock-licence-pasted` (318-330): pastes on the hidden page; the full page draws.
- `explain-free` (343-358): `provider=chatgpt` with no licence on 001; the AI card is Apple's.
- `overview-free` and `findings-free` (new): the tiles 8, 2, 3, 1, one To fix row, 014 under Set aside, the two count lines, one Unlock.
- `overview-free-no-urgent` (new): `fixture=filevault-on`, no licence; the meter 54, "Poor", To fix 7 with no row, "All 7 are in the full version." and "Unlock".
- `overview-ai-free` (1222-1231) reverses: ChatGPT stored, no licence, the order comes from Apple Intelligence and names no hidden item.
- `settings-free-chatgpt-stored` (new): "On this Mac", then "ChatGPT stays set up. I use it again once you have a licence."
- `SETTINGS_FREE_LINE` and `SETTINGS_PAID_LINE` (727-728) re-pinned; `findings-cost-words` (304-306) re-pinned for its licence.
- Shots that break unlicensed, today on DEV with no licence:
  - `overview-inline-actions` (293) needs at least three To fix rows; free draws one. It moves to a licensed base.
  - `expert-wide` (631) opens "The firewall is off" from All checks (638), which free only counts. It opens `/Your disk is not locked/` instead.
  - `findings-left-alone-pill` (2096) asserts the Set aside count equals the drawn cards. It moves to a licensed base. A free twin asserts the Set aside heading counts 3 under `ACCEPTED_001` while two cards are drawn (001 and 014) with "1 more in the full version.".
  - `overview-chosen-line` (2116) throws "the suggested order is empty" once hidden ids and the set-aside 001 drop out. It moves to a licensed base.
  - `daily-week-fix-reading` (3944) and `daily-overview-reading` (3953) use `provider=chatgpt` with no licence. `DemoBriefStore` seeds the daily slot as the URL's provider (adapters/demo.ts:378), and useScan.ts:500 serves it only when it matches `deps.provider()`, which now reads apple. Both add `&licensed=1`.
- The walkAi constants at 989-991 are shared by both lanes. Lane B edits `CHATGPT` and `CLAUDE` (989-990) only. Lane A owns `EXPERT` (991): it adds `&licensed=1` to the `settings-your-ai-*` loop (1148), `settings-your-ai-disconnected` (1165) and the `overview-ai-*` loop (1188), drops the then-doubled flag at 1213 (`overview-ai-connected`), and adds an `EXPERT_FREE` base for `overview-ai-free` and `settings-free-chatgpt-stored`. Unlicensed, every probed state would read Apple's "available", and Disconnect is keyed on the stored provider.

Lane B's walk:

- Base C (2502) is ChatGPT with no licence. walkChat names it about 30 times (harness.ts:2500-3768), mostly for visits that need a remote model or a free fix. Those visits move to a `C_LICENSED` base (`licensed=1`). A new base `C_FREE` (`provider=apple&ai=available`, no licence) drives the free shots.
- Shots on base C that act on a hidden item or on the free three, each moved to `C_LICENSED`: `home-result-untick` (2629), `home-result-accept` (2643), `home-result-left-alone` (2659), `home-result-do-it-typed` (2672), `home-later-typed` (2815) and `home-chat-grouped` (3011) untick or act on TL-MAC-002, or expect three ticked rows, `BATCH_BUTTON` or `CHAT_TICKED_LINE`. `chat-opening-reminder` (3381) uses `remind=due`, which seeds TL-MAC-002, and expects the line said and cleared; 2.6 keeps a hidden reminder unsaid. `chat-whatif` (3398) asks about the firewall, which leaves `whatIf`.
- Free twins on `C_FREE` where the free shape matters: `chat-opening-reminder-free` (a due reminder on 002 is not said and stays due); `home-result-left-alone-free` on 001.
- `home-no-ai` (3025) and `home-no-ai-refusal` (3036) use `provider=chatgpt&ai=not_connected`. Unlicensed the effective provider is Apple, which the demo seeds "available" whenever the URL names another provider (adapters/demo.ts:324-327), so no connect line is drawn and 3033 would wait for `BATCH_BUTTON` in vain. Both move to `C_LICENSED` with `ai=not_connected` and keep today's connect line. Free twins: `home-no-ai-free` on `provider=apple&ai=device_not_eligible` asserts "I can answer that with ChatGPT or Claude in the full version." with "Unlock", no ChatFoot connect line, and `SHOW_BUTTON`; `home-no-ai-apple-off` on `ai=apple_intelligence_not_enabled` asserts "Turn on Apple Intelligence and I can answer that.".
- `home-result-free` (2593-2609): one ticked row, 001, with "I'll show you where"; no `.row-locked`; "7 more things to fix in the full version."; primary "Show me where"; title "8 things to fix. Your Mac: At risk."; opening "I found 8 things. One is urgent: your disk is not locked."; no hidden-for-level line. `RESULT_UNLOCK_LINE` (2255) re-pinned.
- `home-result-free-no-urgent` (new): `fixture=filevault-on` on `C_FREE`; title "7 things to fix. Your Mac: Poor."; no row; "All 7 are in the full version." with "Unlock"; the primary "Full check-up"; the opening "I found 7 things." then "All 7 are in the full version.".
- `chat-show-list-free-no-urgent` (new): the same base; typed "show the list" answers "All 7 things to fix are in the full version."; typed "what is urgent?" answers "Nothing is urgent right now.".
- `home-result-unlock` and `home-result-unlocked` (2610-2625): after the key, 8 rows ticked and "Fix these for me".
- `home-set-aside-free` and `home-set-aside-do-now-free` (new, beside 2886-2910): the shape of 1.2, title "Nothing for me to fix now. 10 wait on you. Your Mac: At risk.", rows 001 and 014, "8 more in the full version.".
- `home-closing-free` (new): "1 fixed, 7 still open.", "All 7 are in the full version.", no "Check again".
- `connect-free` (new): the locked rows with "Plus or Pro, in the full version" and "Pro or Max, in the full version", the note, the billing line and Unlock. The Connect visits at 989-990 move to `licensed=1` (lane B's two constants only, as above).
- `chat-free-do-it` (new): typed "do it for me" answers "All ticked. Tap Show me where when you're ready.".
- `home-result-only-panes` (2687-2690) and `chat-show-list-typed` (3308-3314) follow the single critical step. The latter's pattern `/^\d+ more in the full version\.$/` (3313) becomes the new `CHAT.moreLocked` form.
- The chat's line constants at 2246-2249 (`CHAT_TICK_LINE`, `CHAT_TICKED_LINE`, `CHAT_TICKED_ALREADY_LINE`) stay for the licensed base and gain free forms.

apps/desktop/qa/README.md:161 and 240 describe the new shots. docs/archive/QA-HISTORY.md gets a 2026-10-20 tiers entry when the shots are taken. Earlier entries stay as history.

## 6. Docs to update

- docs/LICENSING.md (A): EUR 39 at lines 3, 112 and 139; `remote_ai` in the `Feature` list at 38; the places the licence field appears at 44 (add the Connect screen, the Full check-up and the hidden finding page); the caption at 50 to match `BUY_CAPTION`; "The lock on the result card" (54-60) rewritten to 1.1; "Free tier" and "Paid" (123-135) rewritten to F1 to F4 and P1, citing this document. Add: malware, planned, not a `Feature` yet. The connected-AI gate is a product gate in the webview, like the fix gate.
- readme.md (shared): EUR 39 at line 3; "with a licence, fixes what it can in place" (not "most": on fresh-install a licence fixes 2 of 5 failing items); line 91 "With a licence and ChatGPT or Claude connected"; "Free and paid" (127-135) rewritten; line 139 "With a licence, Talos Labs explains things with the AI you already pay for. On this Mac is free."
- docs/archive/DESIGN-SIMPLE.md (B): line 7 marked superseded on 2026-10-20; section 8 (461-470) rewritten; the free example (197-218) becomes one ticked row and "7 more things to fix in the full version. Unlock ›"; the copy table row at 505.
- docs/archive/DESIGN-HOME-V2.md (B): line 100 "1 ticked row (001), the unlock row"; line 134 the new `CHAT.moreLocked`; line 168 the free tick line names "Show me where".
- docs/design/DESIGN-AI.md (B): line 7 kept as the maintainer's quote, plus "Price since 2026-10-20: EUR 39 a year."; line 13 replaced by F4; the paywall step at 159-168 marked superseded; a 2026-10-20 copy pass list.
- docs/design/DESIGN-ACCEPT.md (A): lines 18, 78 and 86. There are no free slots; accepting a critical in free keeps it named with its route; remote AI needs a licence.
- docs/design/SECURITY-DETAILS.md (A): line 231 "The licence is a product gate, not a security one. Unlicensed, the webview sends one fix id: TL-MAC-017 with the `revert` choice from the Undo card. The engine binds, previews and confirms it like any other."; line 310 (the `licensed` trust note) adds "Until the webview has pushed once in this process, the watch makes no model call (`gate_pushed`), so a key that turned invalid with no push cannot reach ChatGPT or Claude."; line 320 adds "with a licence"; line 345 adds "and again in the chat when a licence turns a stored provider back on".
- docs/DISTRIBUTION.md (A): line 69 at EUR 39 (Creem about EUR 1.90 a sale with the doc's own USD rate; App Store 15% EUR 5.85); legal question 2 (109-124) gains the fact that connecting ChatGPT or Claude is a paid feature since 2026-10-20, and the Anthropic clauses of question 16.
- docs/design/DESIGN-CHAT.md, DESIGN-AI-PRESENCE.md, DESIGN-V02.md, DESIGN-CHAT-UI.md, DESIGN-WATCH.md, DESIGN.md: one "Superseded on 2026-10-20" line each where they state the free three, AI free once connected or EUR 24, after DESIGN-V02's pattern. No rewrite.
- docs/TASKS.md (shared): row 49, 2026-10-20, the tiers and EUR 39, state "designed", where docs/design/DESIGN-TIERS.md. Row 14's state points to row 49. Rows 4, 14 and 42 stay as history. Row 49 carries the release gate of 3.4. Standing items: set the Creem product to EUR 39; legal question 2 is more pressing; the site names ChatGPT only after OpenAI answers (question 14); Claude in a paid app needs Anthropic's Commercial Terms and a written answer before release (question 16).
- CHANGELOG.md:15-16 and LICENSE.md:17-19 (A drafts, owner approves): "Free: the full check-up, how to fix urgent items yourself, and Apple Intelligence on this Mac. A licence, EUR 39 a year: the fixes the app can make for you, Check again, the menu bar watch, and answers from your own ChatGPT or Claude plan." In LICENSE.md the paid list reads "every fix the app can make for you", since 10 rules are `deep_link` (001, 004, 006, 010, 012, 014, 018, 023, 026, 027) and 5 are `manual` (005, 028, 031, 035, 036), and the app never makes those changes, licence or not. Each text names a provider only once the release ships it (questions 14 and 16); without one it drops the AI clause.

Follow-ups in the aboxho repo (<distribution-repository>), read on 2026-10-20, not edited:

- ventures/taloslabs/site/index.html:9, 84, 88-89, 437, 451, 468, 501, 530-534: "three fixes", "Buy for EUR 24", "EUR 24 a year", "your AI once you connect it", "Connecting is free".
- ventures/taloslabs/site/buy.html:6, 9, 30, 33, 68-69, 78, 103, 119: title, meta, heading and button at EUR 24; "three fixes"; "your AI once you connect it".
- ventures/taloslabs/site/download.html:9, 33, 70: "three fixes".
- ventures/taloslabs/site/faq.html:188, 199: what is free, and EUR 24.
- ventures/taloslabs/site/terms.html:119, 122: EUR 24 and the VAT comment; what the key unlocks gains ChatGPT and Claude.
- ventures/taloslabs/site/refund.html:82, 121: "three fixes".
- ventures/taloslabs/site/privacy.html: AI destinations need "with a licence" (the copy map cites 133-160; I did not re-read it).
- ventures/taloslabs/README.md:38, docs/taloslabs-licences-plan.md:22, docs/taloslabs-go-live.md:18, apps/frontend/src/apps/licences/lib/goLive.ts:95: EUR 24 and the VAT question.
- The Creem product price, set in Creem.
- The site's words should match the app: free is the full check-up, how to fix urgent things yourself, and Apple Intelligence on this Mac; the licence, EUR 39 a year, adds the fixes the app can make for you, Check again, the menu bar watch, and answers from your own ChatGPT or Claude plan, billed to that plan. The site names a provider only once the release ships it.
- Ordering: these land before any build with these tiers reaches users (the release gate in 3.4).

## 7. Open decisions

Each has a default. The build takes the default unless the maintainer says otherwise.

1. The count line's wording. "findings" is a banned word in the app. Default: "7 more things to fix in the full version."
2. One number or two. the maintainer's example said "9 more" on a Mac with 10 failing items. Under question 3's default, 8 are hidden on the dev machine: 7 to fix and 1 set aside (029). The result card counts the 7, so the band's "8 things to fix" equals the drawn row plus the line. The Set aside card counts the 1. The write-up uses the same split and says "not listed in the free version". Default: two lines, 7 and 1.
3. Failing items the app always leaves to the person (`LEFT_ALONE`, plan.ts:14): 005, 014, 017, 018, 024, 028, 031, 035, 036. The earlier list here (005, 014, 031) was incomplete. 035 ("An app skipped the usual safety checks") and 036 ("An extra file is added to every app you open") are signs of bad software, and their route is the same in both versions. 028 fails only after the person grants Full Disk Access, which free asks for. The full version adds no fix for any of the nine, so hiding them would sell only their names. Default: free names them with their reason line (2.1, 2.4). This departs from F3's wording, which counts every non-critical item; please confirm. The other choice is count only, as F3 reads. With it, drop the permission line from the free result card, since 028 would turn a visible "Couldn't check" row into one more count behind the lock. Items put off or chosen under an earlier licence stay count only either way. **Owner, 2026-10-21: yes, free names them** (the default stands).
4. Review items with an in-app fix (017, 025). Default: free shows their pane or steps with the offer under them, as F2 reads.
5. 017's "Undo" of the password rule the app set. Settled after review: the revert is free (1.5, 2.2). It only reverses the app's own change, and without it a person whose licence lapsed or was refunded could remove that policy only from Terminal. It is the one admin dialog free can open.
6. A hidden item's page. Default: the lock card only, with no headline or evidence.
7. What Apple Intelligence sees in free. Default: the hidden items are left out of what it is sent, the counts stay real, and it is told how many are hidden and not to guess at them (2.5). It cannot name them. The other choice lets it see everything and name them in prose.
8. After a key, a critical in-app rule that free planned as its pane. Default: it stays a pane for this check-up and becomes an in-app fix from the next one. No such rule exists today.
9. A free person with ChatGPT stored who taps "Use this Mac". Default: the ChatGPT sign-in is kept, and ChatGPT is used again once a licence is active.
10. A licence removed mid-check-up. Default: the landed cards stay, every in-app fix tap answers "I fix things for you in the full version.", on a critical rule with its free route ("Show me where" or "Show me how"), and the next check-up lands free.
11. The "Show me where" link on a chosen critical row of the home's Set aside list. Default: drawn in both versions, so there is one rule.
12. The price inside the app. Default: none. The shop is the one place it lives.
13. LICENSE.md and CHANGELOG.md. Default: the wording in section 6, published only after you approve it.
14. ChatGPT in a paid app (docs/DISTRIBUTION.md legal question 2). Connecting ChatGPT is now part of what the licence sells. OpenAI's quickstart says "Sign in with ChatGPT is currently available to selected commercial partners through a limited trial. ChatGPT plan usage is available to all open-source partners and selected private clients." (https://developers.openai.com/siwc/quickstart, read 2026-10-21). The reviewer reports that https://developers.openai.com/siwc/token-sharing-open-source limits plan usage to open-source and locally hosted apps and sends paid apps to an interest form; I did not read that page. The terms page https://openai.com/policies/sign-in-with-chatgpt-terms/ returned 403 to the reviewer on 2026-10-21 and is unread. Selling a listed feature the build does not offer is a misstated main characteristic; the reviewer cites the Unfair Commercial Practices Directive Art. 6(1)(b) and Directive (EU) 2019/770 Art. 8(1)(b), which I did not read. Default: if OpenAI's approval is not in hand at release, ship with `TALOS_CHATGPT_OFF`. The paid copy follows the flag (1.6, 1.7, section 6), so a build without ChatGPT never names it. Read the terms page in a browser before release.
    **Owner, 2026-10-21: ship with ChatGPT on.** The release does not wait for OpenAI's approval and does not set `TALOS_CHATGPT_OFF`; the paid copy names ChatGPT. The kill switch and the flag-driven copy stay, so a later build can turn it off without a code change. Reading OpenAI's terms page and the interest form stays a recommended follow-up, not a release gate.
15. The malware features. Default: a comment in the `Feature` type and a "Planned" line in LICENSING.md, no copy and no UI until the research lands. When they are built, a detection is named in free, as 035 and 036 are (question 3), and only the response is paid.
16. Claude in a paid app. Anthropic's Claude Code legal page (https://code.claude.com/docs/en/legal-and-compliance, read 2026-10-21) says:
    - "preinstalling or running Claude Code in your products or services ... requires agreeing to our Commercial Terms of Service";
    - "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential";
    - "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users";
    - the carve-out: the rule does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription".
    The Consumer Terms section 3 (https://www.anthropic.com/legal/consumer-terms, read 2026-10-21) bar access "through automated or non-human means, whether through a bot, script, or otherwise" except "via an Anthropic API Key or where we otherwise explicitly permit it". Talos sends its own prompts through `claude -p` under the person's Pro or Max plan, and the paid watch does it on a timer from Rust. Until 2026-10-20 this route was free; now the licence sells it, which is the case the "resell, or intermediate" clause covers. DESIGN-AI.md:231 already says Anthropic has not confirmed that an app may start the sign-in. Under question 14's default, Claude may be the only paid AI. Default: before release the maintainer accepts Anthropic's Commercial Terms for Talos Labs and asks Anthropic in writing (the page's contact-sales link) whether a paid app may gate the `claude_plan` route. Without a yes, the release ships with `TALOS_CLAUDE_PLAN_OFF`. The paid copy sells the app's features, not the provider, and says use is billed to the person's own plan (1.6, 1.7). With both providers off the licence sells no AI: `PAID_LINE_NO_AI`, and no Connect note or Unlock.
    **Owner, 2026-10-21: ship with Claude on.** The release does not wait for a written answer from Anthropic and does not set `TALOS_CLAUDE_PLAN_OFF`; the paid copy names Claude. Accepting Anthropic's Commercial Terms and asking Anthropic stay recommended follow-ups, not release gates. With both providers on, `PAID_LINE` applies and `PAID_LINE_NO_AI` is used only by a build that sets both kill switches.
17. The chat when a key turns a stored ChatGPT or Claude back on. Default: the visible messages stay, the model's history starts at the key, and one line says answers now leave this Mac (2.7). The other choice is to reset the transcript, as a provider change does today.

## 8. Review notes (2026-10-20)

The review of 2026-10-21 raised 42 findings. Every factual claim I checked held against the tree on 2026-10-21; the doc above takes them in. No finding was rejected outright. These parts were not taken, or were taken with a change:

- Home `home-no-ai` and `home-no-ai-refusal` rebased on `device_not_eligible` with `SHOW_BUTTON`: not taken. Under the no-AI lines of 1.3 that state draws no connect line, so both shots move to `C_LICENSED` and free twins carry the free shape (5.3).
- "State in P1 that a detection is always named in free": not taken. P1 is the maintainer's quote; the rule went into question 15's default.
- `ExplainerContext.hidden` required: made optional, so licensed contexts, the schema fixture and the frozen prompts stay unchanged.
- A "Both" form for a group of two: not taken. "All {n} are in the full version." reads for any n above 1.
- `PAID_LINE` "...and your own AI plan": reworded to "answers from your own AI plan". The first reads as if the licence adds the plan.
- Make `gate`, `locked` and `hidden` optional in step 3: not taken. Step 3 lists and updates their callers instead (3.4).
- The relabel's two options: the doc takes "keep the messages, start the model history at the key"; the reset is question 17.
- `DAILY.clause.checkedFree`: unlicensed only. A licensed person with the watch off keeps today's line; that case is outside this design.
- LICENSE.md wording: the "keep every fix" and "never every fix" findings merge as "every fix the app can make for you". The labels.test check covers app strings only.
- The unlicensed no-AI lines: Apple Intelligence off is checked first, since it is the free route, before the stored-provider and full-version lines.
- 029's "hidden for your level" line: the full fold was taken, not the minimum (drop `RESULT.hiddenLink` only).
- 028 and the permission line: resolved by question 3's default (028 is named after the grant), so the permission line stays.
