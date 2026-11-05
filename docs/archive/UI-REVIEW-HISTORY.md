# UI design review

> Historical reference. This document records an earlier design or validation run. It is not the current setup or release policy. Start with the [documentation index](../README.md).

## Light-led workspace, 26 October 2026

Talos uses the light Mineral surfaces by default, even when macOS prefers dark mode. Native form controls use `color-scheme: light` to match. The espresso title strip remains a dark brand accent, with paper navigation selection, cream status pills and a peach keyboard focus ring. No appearance setting was added. An explicit `data-theme="dark"` palette remains available for future use, but the app does not set it today.

The FileVault action appears as a compact paper card directly below the opening result. It has one rust primary action and a short handoff sentence. Guide me stays secondary while this urgent action is present. File and software detail surfaces, research source links, Watch gaps and AI connection states use the same light surfaces and Mineral tokens.

Chromium and WebKit each covered 900 × 600, 900 × 850, 1100 × 760 and 1512 × 900 in both emulated OS schemes, with reduced motion enabled. Each run captured 64 workspace screenshots and passed with no axe violations, horizontal overflow, browser errors or keyboard tab failures. These are fixture-backed browser checks. They do not exercise live AI, native settings handoffs or real security actions. Evidence is in `/tmp/talos-filevault-theme-v2/`, `/tmp/talos-filevault-theme-v2-webkit/` and `/tmp/talos-theme-webkit-20261026/`.

A focused follow-up confirmed the title-strip keyboard ring uses the peach shell token at 2 px on a dark background. The contrast script passes all measured pairs.

## Clearer security review, 26 October 2026

The default review is aimed at people who do not manage software inventories. It leads with verified file and software findings and a plain next step. Partial file and software checks also stay visible with a review action, even when they found no detection. An incomplete check cannot look like an empty completed result. Unconfirmed threat research stays behind an optional research-details disclosure. The visible summary says that reports have not been confirmed to affect the Mac. Sources and uncertainty remain available when opened. High technical profile and Developer mode open technical evidence by default.

Software review describes what Talos can and cannot update before a person confirms a plan. Paths, version matrices and coverage live under technical-details disclosures. Historical malware alerts are labeled as saved alerts and do not claim a current detection. A short recovery-steps action gives a safe next step without starting a scan or update. It conditions credential changes on whether the copy ran and limits replacement advice to copies the person still has.

The research, software and update flows were checked with demo fixtures. The advisory browser walk covered four viewport and scheme cases with no runtime errors, overflow or serious/critical accessibility findings. The expanded workspace matrix covered eight viewport and scheme cases with 66 screenshots and no overflow, runtime errors, keyboard-focus failures or serious/critical accessibility findings. Exact evidence is in `/tmp/talos-advisory-lowtech/results.json` and `/tmp/talos-workspace-advisory-high/results.json`.

The process-stop failure path now moves focus after React commits the fresh-preview state. This avoids focusing a button before it replaces the consumed confirmation. The focused failure test passed five repeated runs. The protection component test passed with the focused advisory tests. The final desktop suite passed 2,160 tests after this fix. These checks use fixtures. They do not stop or inspect real processes.

The final low-profile browser check covers the default Review queue and optional checks in Chromium and WebKit. The FileVault guided flow also passed 15 fixture cases in each engine. Neither check changes macOS settings or invokes a live account.

Fixture-only follow-up at 900 × 600 covered first launch, a timed-out check with its retry action, Settings, AI connected and unavailable states, and the Connect chooser's “Not now” return to the AI panel. The return preserved the disconnected status and did not start a connection. No account or native settings action was invoked.

The managed AI recovery row no longer repeats the provider name already shown by its parent. It keeps the failure text and recovery control. The chat recovery status retains its provider label.

After that change, the 900 × 600 dark-emulated AI-unavailable fixture passed a focused axe check with 0 violations, 40 passing rules and 0 page errors. The component suite passed 14 tests.

## Current workspace, 25 October 2026

Daily protection is managed beside the conversation. The main navigation has Guide, Security and Settings. The side panel has Review, Watch, History and AI. Legacy software and file-settings links open the matching panel. The chat, its draft and its in-flight answer stay in place while panels change.

| Place | Responsibility |
|---|---|
| Review | Check-up summary and optional checklist, file detections, grouped software matches and dated AI research cards. File responses and software update reviews open inside this panel. |
| Watch | Mac watch, notifications and schedule, Downloads monitoring, and internet threat research. Each switch is visible beside its state. A paused Mac watch offers Resume. |
| History | Retained local checks, changes and response outcomes. Filter by source, follow records for the same file incident, or open the current review. Refresh reads saved history without starting checks. |
| AI | The current account, connection recovery, provider choice, disconnect, AI switch and About you. A connected account has one Change action. |
| Settings | Licence, privacy and permissions, retained start-up items, app information and advanced local-model/developer setup. |
| Header | Text and icon indicators for AI readiness and Mac watch state. Warning states open the canonical controls. Unknown, off, paused, gated and incomplete coverage stay distinct. |

Research reads readiness for its selected provider. It reuses chat readiness when both use the same enabled provider. A separate provider receives an availability check without changing chat, enabling research or starting sign-in. Unknown status is not connected. A successful connection removes the connection prompt. Enabling research remains explicit, with product-name disclosure visible before the switch.

Research cards show source type, severity, product relevance and unverified exposure before expansion. Expanding a card reveals evidence, the next step and indexed source actions. Titles align left and long source URLs wrap. Native file detections and version matches retain separate labels and their original confirmations.

The implementation uses [Radix Tabs](https://www.radix-ui.com/primitives/docs/components/tabs) and [Radix Switch](https://www.radix-ui.com/primitives/docs/components/switch), with the existing Mineral tokens. This adds accessible keyboard behavior while keeping one styling system. Cards, selected tabs, focus rings and restrained press/hover transitions give controls a clear hierarchy. Reduced motion suppresses transitions. The panel body scrolls independently at the supported Mac window sizes.

Keyboard tab selection retains focus on the selected tab. Header links and detail navigation focus the panel body. Clicking Review from a detail returns to the queue. Opening a panel starts no scan, research or model generation. Mac watch changes show pending state and retain the last verified selection until confirmed. Failed writes remain visible. Test evidence is in the matching [QA report](QA-HISTORY.md).

The dated reviews below retain their historical layouts and test results.

The 2026-10-22 review covered the desktop UI and its regression checks. the maintainer confirmed that the other active session should keep the move-aside engine and adapters. Those source changes were preserved. The Home V2 and Mineral audit of 2026-10-23 follows below.

## Current design

The precedence rules in [V1-VERIFICATION](V1-VERIFICATION.md) still apply. [DESIGN-MOVE-ASIDE](../design/DESIGN-MOVE-ASIDE.md) adds user-level move and restore actions to V1. It supersedes the older removal of those actions only for flagged files in the person's LaunchAgents folder. The administrator helper and other platforms remain post-V1 work.

| Plan | UI requirement checked |
|---|---|
| DESIGN-MOVE-ASIDE | Move it aside uses the watch action only for an explicit user-agent row with a path. Other scopes keep the Login Items route. Settings lists moved files, hides names under Details, and requires a separate restore confirmation. Undo works without a licence or active watch. |
| DESIGN-V1-NO-ADMIN | Settings routes remain available after a failed watch action. The UI adds no privileged command or password prompt. |
| DESIGN-TIERS | The watch remains licensed. Undo is outside that gate. A separate short paid-feature line describes the move and Put it back. Existing AI-provider and free-check-up gates remain in force. |
| DESIGN-HOME-V2 and DESIGN-SIMPLE | The panel and chat remain the home. Settings keeps Your AI first and the licensed Watch section second. Moved aside appears only when there are entries. |
| DESIGN-WATCH, DESIGN-THREATS-V2 and DESIGN-WATCH-WINDOW | Names and paths stay under Details. App bundles get no move button. The disconnect screen now says that disconnecting does not remove the item or clear its alert. The app screen explains that a self-built app can trigger the finding. |
| DESIGN-CHAT, DESIGN-CHAT-UI and DESIGN-AGENT | A reviewed look card uses the same completion check as an act card. Its primary stops offering the completed flow. Move failures open the promised Settings pane. Restore failures keep a retry available. |
| DESIGN-MINERAL, DESIGN-WARMTH and DESIGN-ITERATION-5 | Existing tokens, type, controls and disclosure patterns are reused. New fixed Settings copy is covered by the 120-character, two-sentence and banned-word checks. Expanded fishy Details uses less spacing in short windows. |
| DESIGN-PLAYFUL | No new animation is added. Motion and reduced-motion checks cover the existing app. |
| DESIGN-ACCEPT, DESIGN-DAILY, DESIGN-JOURNAL and DESIGN-AI-PRESENCE | Existing tests and browser walks cover their UI. The new screens use the watch port and add no fields to a model payload. |

## Fixes

- Added Move it aside to the user start-up-file screen. The program and its source button remain under Details.
- Added Moved aside to Settings. Put it back focuses Cancel first, locks while running, and focuses its result after completion.
- Restore re-reads the list after success. Multiple copies of one original keep separate rows. The confirmation names the newest copy because that is what the engine restores.
- Fixed the watch failure handoff. Show me where opens Login Items before advancing.
- Fixed completed look cards offering their flow again.
- Clarified the Wi-Fi step and self-built app finding. No detection is automatically acknowledged.
- Moved sheet focus before paint. This closes the intermittent removal-dialog focus failure seen in the full test run.
- Reduced spacing around expanded evidence in short windows. The first browser pass found the noticed screen's primary 4 px and its link 51 px below the 600 px fold.

## Verification

| Check | Result |
|---|---|
| Core tests | 96 files, 1,155 passed |
| Desktop tests | 142 files, 1,879 passed |
| Typechecks | core, desktop and QA pass |
| Builds | production web build and isolated demo build pass |
| Accessibility | full browser walk: 0 axe violations |
| Motion | eight moments in normal and reduced motion, plus the idle check, pass. The script keeps its four documented exclusions for removed or separately covered moments. |
| WebKit | result home and the waiting chat pass |
| Targeted browser check | reviewed look card, unlicensed undo, confirmation and restore pass at 900 x 600. The restored result receives keyboard focus. |
| Final watch screenshots | 189 screenshots, no layout warnings. Includes the reviewed look card and unlicensed undo. |
| Full screenshot walk | 1,100 screenshots across the expert, guided, AI, watch, accept, chat and daily walks. No layout warnings. |

Evidence is under `/tmp/talos-ui-design-20261022`. `screens.log` and `screens/` hold the full browser walk. `watch-final.log` and `watch-final/` hold the final watch and undo checks. The earlier `watch.log` records the spacing failures that led to the fix. `tests.log`, `typecheck.log`, `production.log`, `axe.json`, `motion.log`, `webkit.log` and `targeted.log` hold the other results. `guided-fishy-noticed-details-smoke.png` shows the expanded evidence in a fixed 900 x 600 viewport. Other guided screenshots use the harness's full-content capture.

Browser checks use demo adapters. Native file moves, macOS settings changes, live AI, signed notifications and notarisation need their own evidence. The open native and release gates in V1-VERIFICATION remain open.


## Home V2 and Mineral audit on 2026-10-23

the maintainer selected Home V2 and Mineral as the audit references. The audit uses Home V2's final As built sections, with DESIGN-SIMPLE, DESIGN-TIERS and DESIGN-V1-NO-ADMIN taking precedence over superseded flows. Warmth and Playful own their later visual and motion decisions.

### Findings and fixes

| Finding | Before | Current behaviour | Evidence |
|---|---|---|---|
| Wrapped drafts did not grow | The field counted newline characters only. At 1100 px, a wrapped draft had 218 px of content inside a 40 px field. | The field measures wrapped content, grows to its CSS limit of 140 px, shrinks after deletion and reflows when its width changes. | `qa/home-design.ts` in Chrome and WebKit, both schemes, 900, 1100 and 1512 px. |
| A watch alert could receive focus outside the window | At 900 x 600 the focused headline was at y 966 and the primary at y 1076. The person still saw the check-up list. | Watch alerts and promoted cards reveal themselves in the stacked page. The headline and primary are visible without a test scrolling to them. | The same browser check opens look and act alerts directly at 900 x 600, in normal and reduced motion. |
| A fresh panel inherited the old top fade | Scrolling the result set `scrolled`. A new working body started at scrollTop 0 with the same class. | The top and bottom fades follow the current body's measured scroll position before paint. | The new panel regression fails before the fix and passes after it. |
| Mineral still described superseded flows | Its text named the removed kit folder and sidebar, the old administrator flow and the visible AI verification badge. | Current scope and rules identify the retained assets and current Home V2, Warmth, tiers and no-admin decisions. | DESIGN-MINERAL and DESIGN-HOME-V2 now name the applicable precedence. |

The standard screenshot walk reaches states at the wide design size and positions the page for narrow captures. It therefore did not establish that an alert arriving directly in a narrow window was visible. The new check observes the alert before any screenshot helper scrolls the page.

### Contract coverage

| Contract | Check |
|---|---|
| Home layout | The panel and chat remain separate. The 55/45 split starts at 1100 px. The layout stacks below it. The panel and chat retain their scroll regions and sticky controls. |
| Panel states | Ready, diagnosing, stopped, failed, result, free result, unlock, accept, working, done, manual watcher, cancellation and closing are covered by the guided and chat walks. |
| Counts and actions | Existing tally rules, set-aside groups, hidden checks, unknown readings and the single prominent primary remain in force. The audit does not restore the removed password flow. |
| Chat | Bubbles, marks, grouping, chips, waiting dots, streaming caret, Stop, keyboard controls and the new-message pill retain their Home V2 behaviour. |
| Mineral surfaces | Sand, paper and clay tokens, system typography, hairlines, status words and icons match the current design. All contrast-script pairs pass. No palette or font change was needed. |
| Motion | Existing normal and reduced-motion smoke checks pass. The new alert-visibility check covers both modes in Chrome and WebKit. |

The original panel's 16 px radius, chat bubbles, 22 px composer and message-pill shadow are Home V2 decisions. They are not treated as violations of Mineral's base control, card and sheet radii.

Evidence is in `/tmp/talos-home-audit-20261023/`, `/tmp/talos-home-audit-qa-20261023/` and `/tmp/talos-home-design-motion-{chrome,webkit}-20261023/`. The first directory records the observed defects before the fixes. The new browser check is repeatable through the commands in `apps/desktop/qa/README.md`.

Native VoiceOver, live provider behaviour, signed notification taps and real settings changes retain their open gates in V1-VERIFICATION. The installed Applications copy differs from the latest builds and has a broken resource seal. Those native checks must use the replacement bundle.


### Audit validation

| Check | Result |
|---|---|
| Core tests | 1,155 pass. |
| Desktop tests | 1,908 pass, including the fresh-body fade regression. |
| Typechecks and build | Desktop, QA and production web build pass. |
| Guided and chat screenshots | 94 guided and 428 chat captures. Both walks exit 0 with no layout warnings. |
| Guided and chat accessibility | Both axe walks report zero violations. |
| Focused interactions | Draft sizing and watch visibility pass in Chrome and WebKit, both schemes, with normal and reduced-motion alert cases. |
| Mineral contrast | All measured pairs pass. The generated contrast table is unchanged. |
| Motion | All current moments pass in normal and reduced motion. The four documented exclusions remain. |
| Existing WebKit walk | The result home and waiting model turn pass. |
| Fresh local app | Host arm64 build succeeds. App and helper pass strict signature checks. Resource seal, bundle identifier and icon are correct. Signing is ad hoc. |

Logs use `/tmp/talos-home-audit-*-20261023.log`. The native bundle evidence is `/tmp/talos-home-audit-qa-20261023/native-bundle.json`. The build is `apps/desktop/src-tauri/target-check/release/bundle/macos/Talos Labs.app`. The running Applications copy was not replaced or quit. Changes remain uncommitted.

## Second verification pass on 2026-10-23

the maintainer requested another pass on the current build. Three new readiness regressions failed before the fix. A pending response from the old provider could populate the new provider's state. It could also block that provider's first probe. A retired polling interval could stop its replacement when its pending response became terminal.

`useAiAvailability` now owns pending probes and timers per explainer session. It discards results from retired sessions. Each polling interval stops only itself. The three regressions pass after the fix.

The new `qa/home-recovery.ts` exercises failures through the app's controls. It retries all three scan errors, stops and restarts collection, and retries a provider failure, timeout and rejected model output. It checks the question sent, request count and editable composer after recovery. A manual retry retains the failed exchange and appends a new one, as the chat contract specifies.

| Check | Result |
|---|---|
| Core and desktop tests | 1,155 core and 1,911 desktop pass. |
| Rust default tests | 653 pass, 12 opt-in tests excluded. |
| Types, clippy and formatting | Core, desktop and QA types pass. Clippy and rustfmt pass. |
| Production build | Web build, universal helper and host arm64 app build pass. |
| Home V2 layout | Draft sizing, reflow and direct alert visibility pass again in Chrome and WebKit. Both schemes, design widths and alert motion modes are covered. |
| Failure recovery | 28 cases per browser pass in Chrome and WebKit. No browser runtime errors. |
| AI accessibility walk | Zero axe violations. |
| Installed app | Replaced the stale copy with the tested bundle after a graceful quit. The installed app and helper pass strict signature verification. Executable hashes match the build. Signing remains ad hoc. |
| Native check-up | Typed “Check again” starts and completes real collection. All 17 sections return: 16 readable, listeners permission_denied. The saved report and home agree on the current findings. |
| Native navigation and cancellation | Full check-up opens and Back returns home. The manual disk step enters its watcher. Cancel restores its idle controls and “Stopped watching.” No security setting was changed. |

The original installed copy is preserved at `/tmp/talos-second-native/previous/Talos Labs.app`. Native evidence, installation hashes, report summaries and AX snapshots are in `/tmp/talos-second-native/`. Browser evidence is in `/tmp/talos-second-{design,recovery}-{chrome,webkit}/`. Logs use `/tmp/talos-second-*.log`.

The first native capture was blank while the app was in the background. Foreground activation exposed the rendered home. the maintainer confirmed that the closes during inspection were manual. They are not counted as app failures. A stable native 900 px capture and the actual System Settings destination were not established in this pass. The browser's 900 px checks pass. Live AI, native VoiceOver, real setting changes, signed notifications and notarisation remain separate checks. File malware detection, embedded inference and verified host isolation remain proposals.


## File checks and optional local AI, 2026-10-23

The six licensed Settings sections remain. Downloaded local AI is a disclosure inside Your AI. File checks and Downloads monitoring are inside Watch. Restore remains reachable without a licence. Home shows a separate persistent file-detection notice with a Review action. It does not alter the posture grade.

`qa/local-protection.ts` passes in Chrome and WebKit at 900, 1100 and 1512 px, in light and dark. It exercises both file confirmations, monitoring opt-in/out and the separate model download/selection actions. It checks six sections, horizontal overflow, browser errors and serious/critical axe violations. The existing Home V2 sizing and alert checks pass in both engines. Browser fixtures do not establish native detection or inference. See the local protection entry in QA-REPORT for native evidence and remaining limits.


The universal native bundle is installed and passes strict signature checks for the app and both helpers. At 900 x 600, native Settings exposes an enabled Check files control with ClamAV/current rules and an enabled Use local model control with verified weights. The model stays optional. The window is closed after the check. This does not close the remaining live-provider or closed-window detection acceptance cases.


## Settings and update guidance, 24 October 2026

Common Settings controls remain visible. Advanced contains local AI and developer tools and stays closed on entry. Long privacy, watch, file-check and build explanations use closed disclosures. Detections and incomplete file-check coverage remain visible. A direct local-model setup link opens the required disclosures.

The update sheet offers an action Talos can perform or a short handoff with Copy update instructions. Eight separate project copies no longer expand into a list of paths on entry. The technical list stays available under Technical details. Automatic consent remains closed and off until the person chooses it.

A start-up alert now selects only the program associated with its derived risk signal. Verified Malwarebytes components receive keep-running guidance. A missing match produces a refresh instruction. The native boundary independently protects verified components from heuristic stop and move actions.

Core, desktop and native regression suites pass. Chrome and WebKit each pass 14 focused settings, protection and update flows without runtime errors, overflow or serious/critical accessibility findings. See the matching QA-REPORT entry for evidence and limits.

## Personal security assistant review, 25 October 2026

The review preserves the guided workspace, optional checklist, four destinations and Mineral tokens. It focuses on the meaning of each status and the next useful action.

| Finding | Change |
|---|---|
| The overview did not distinguish first run, failure and a completed check with no fixes. | Check-up status names the current phase. Zero pending fixes keeps a separate review line when checks are unknown or set aside. |
| A settings result could be read as the whole Mac's protection state. | Home explains that the check-up covers selected settings. File and software checks remain separate. Their existing review actions stay visible. |
| An installed file checker could be confused with a completed scan. | File checker status names setup, missing rules, stale rules or readiness. Last file check remains the result of an actual scan. Reading readiness starts no scan or model call. |
| Missing scanner setup pointed to a disclosure without opening it. | Review setup requirements opens File check options and focuses its summary. The control names its target through aria-controls. Check files stays disabled until the native checker is ready. |

The all-unavailable fixture exposed an additional false reassurance in the authored chat opening. It now says I checked what I could and Some checks need a closer look when unknown or review results remain. It preserves the existing set-aside count. A complete check with no pending work keeps its normal result. This rule applies with AI off.

Chrome and WebKit coverage includes light and dark at 900, 1100 and 1512 px. The focused status cases verify unknown coverage, disabled scanning and keyboard focus after opening setup. Existing guidance and file-response walks cover navigation, confirmation, monitoring and model setup. These use fixture adapters. Native detection efficacy, hardware qualification and the proposed hybrid assistant have separate gates in [AI-SECURITY-ROADMAP](../design/AI-SECURITY-ROADMAP.md). Test totals and evidence are recorded in the matching QA-REPORT entry.

## Five further assistant iterations, 25 October 2026

| Cycle | Interface decision |
|---|---|
| 1. File coverage | Home shows off, running, paused, missed files and unavailable status. Review settings opens and focuses file protection. |
| 2. Software threats | Internet research shows off, never run, saved, stale and failed states. A failed refresh preserves the report's original date. Review opens and focuses the research controls. |
| 3. AI availability | Cloud errors offer Review local AI beside the existing recovery action. Opening setup changes no provider and starts no download. |
| 4. Response and recovery | Failed move and restore keep the confirmation open. Success focuses the result. A consumed stop preview is discarded, and failure focuses the fresh-check action. |
| 5. Integrated status | Protection status sits beside the checklist links. It answers from local status with scope, dates and gaps. The links wrap at narrow widths. |

These changes keep four navigation destinations and the optional checklist. The status answer remains useful when no model is ready or no check-up exists. It performs no response action. The per-cycle browser checks and final regression results are in [QA-REPORT](QA-HISTORY.md).

## Four long-tail iterations, 25 October 2026

| Cycle | Long-tail behavior |
|---|---|
| 6. Evidence ordering | Older file-status replies cannot overwrite the Home alert. A pending answer cannot cross report, provider or entitlement changes. Active tasks and saved results have separate wording. |
| 7. Interrupted response | Restores recovered after restart retain their verified outcome. Failed stops show saved partial evidence and require a new preview. They do not claim that no program stopped. |
| 8. Provider recovery | A delayed readiness result cannot retry a request after its provider, model, AI switch or entitlement changes. New controls do not inherit the old operation's checking or error state. |
| 9. Degraded evidence | Invalid and future research dates preserve the report and show time unavailable. Lost Settings status reads time out and offer Reload file status. A verified action closes its confirmation even if reloading fails. |

Reload reads saved state and performs no action. Stale action controls remain disabled until the read succeeds. The existing navigation, checklist disclosure and local setup controls remain. Fixture browser checks cover each cycle in Chrome and WebKit, with native scratch tests for restore recovery and freshness. See [QA-REPORT](QA-HISTORY.md).

## Four further long-tail iterations, 25 October 2026

| Cycle | Interface decision |
|---|---|
| 10. Unavailable file status | Disable rule updates, folder changes and enabling monitoring until status recovers. Keep Stop, Reload and turning off known-enabled monitoring available. Preserve a verified action result after a failed read. |
| 11. Stalled AI recovery | End the visible connection wait after ten seconds. Offer Change AI without changing provider, starting inference or resending a question. Re-enable manual checking when the same pending probe finishes. |
| 12. Update approval | Ignore reads started before revocation. Show a pending state and prevent duplicate revocation. A failed save retains the last known approval and an error with a retry action. Success clears the error. |
| 13. Historical process results | Label saved stop results as history with a full date and time. Preserve counts and uncertainty. Direct the user to a fresh process check before another confirmed stop. |

The four destinations and existing disclosures remain. Recovery actions name the state they can establish. A saved stop result cannot imply that a program is still stopped. Browser checks cover both schemes and the three design widths in Chrome and WebKit. Native races and deferred replies are exercised in deterministic tests. Evidence is recorded in [QA-REPORT](QA-HISTORY.md).
