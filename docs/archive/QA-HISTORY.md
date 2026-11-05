# QA report

> Historical reference. This document records an earlier design or validation run. It is not the current setup or release policy. Start with the [documentation index](../README.md).

## Bounded chat status and adapter ownership, 28 October 2026

Local Protection status replies now use the same per-adapter and per-channel read pool as the file, software and research views. Repeated replies cannot accumulate native reads after timeouts. Each reply has a five-second deadline that includes waiting for a slot. Expired queued reads are removed. Timed-out IPC keeps its slot until its real reply settles. Ready sources remain readable when another channel is blocked. Waiting chat and view readers share the rotating notification order.

File review state now belongs to its protection adapter. Replacing the adapter hides the previous incidents, errors and busy controls in the first render. A deferred-read regression observes the adapter-switch commit before passive effects. Late action, monitoring and cancellation replies cannot replace the new adapter's state.

Watch memory parsing rejects calendar rollovers, date-only text, missing zones and invalid clock values. A malformed saved Not now time cannot suppress advice. Valid offsets and up to nine fractional digits remain supported. Native process-response History records success when the response was complete and persisted before a late cancellation arrived. Incomplete cancelled work still records cancellation.

| Check | Result |
|---|---|
| Core | 1,171 tests pass in 97 files. Core and test types pass. |
| Desktop | 2,224 tests pass in 168 files. App and QA types pass. Production web build passes with the existing bundle-size warning. |
| Native | 754 library tests pass, 13 are ignored and three established host-signature tests are filtered. The known vnode test passes in this run. Both disposable-process response integration tests pass. Formatting and strict all-target Clippy pass. |
| Read recovery | Regressions cover repeated timed-out replies, shared UI/chat capacity, queue deadlines, late raw replies, separate channels and adapters, synchronous failures and competing waiting readers. |
| Browser | Chromium and WebKit each pass six Protection status layouts and six protection/setup flows. History passes 36 screenshots per engine. Serious/critical axe, overflow and runtime-error checks pass. Representative 900 × 600 screenshots were reviewed. |

The first full desktop run exposed two real-clock fixture failures. Across the UK clock change, a seven-day interval at 23:00 UTC spans seven local calendar dates, while the tests assumed eight. The journal tests now pin local noon. All 150 chat tests pass, and the five affected scope tests also pass under America/New_York. Production calendar-day counting is unchanged. The older Protection status browser case now selects the detailed profile and waits for the baseline check before asking about its saved result. It verifies that button and typed status requests start no scan, model request or Watch action.

Native exclusions remain `collect::macos::apps::tests::the_real_runner_reads_a_system_binary_and_an_unsigned_file`, `watch::signals::tests::codesign_runs_with_the_separator_on_a_real_binary` and `ai::claude_code::tests::verify_refuses_other_signers_and_unsigned_copies`. Ignored live and environment tests remain ignored. Browser actions use demo adapters. Native integration uses disposable executables. The installed app and host security settings were not changed. Changes remain uncommitted.

Final suite and type output is `/tmp/talos-cycle81-tests-final.log` and `/tmp/talos-cycle81-types-final.log`. Build output is `/tmp/talos-cycle81-build.log`. The initial fixture failures remain in `/tmp/talos-cycle81-tests.log`. Focused chat, alternate-zone and process-integration output is `/tmp/talos-cycle81-chat-focused.log`, `/tmp/talos-cycle81-scope-new-york.log` and `/tmp/talos-cycle81-process-integration.log`. Native library, format and Clippy results were captured in terminal output. Browser evidence is in `/tmp/talos-cycle81-status-{chromium,webkit}/`, `/tmp/talos-review81-local-{chrome,webkit}-final/` and `/tmp/talos-review81-history-{chrome,webkit}/`. Repeatable checks are `apps/desktop/qa/security-assistant.ts --iteration=5`, `apps/desktop/qa/local-protection.ts` and `apps/desktop/qa/security-history.ts`.

## Shared file reads and resolved Watch conditions, 28 October 2026

Cleared Watch signals no longer satisfy a playbook action trigger. Both TypeScript and Rust validators drop advice to turn on the firewall when the only matching signal says the firewall condition cleared. Other valid verdict fields are kept.

File review, detection notices, coverage status and the file-check panel now share a two-request limit per protection adapter. Each view coalesces refresh events behind one logical read. The limit survives reopening while old IPC replies remain unresolved. Waiting views get bounded recovery, including when another view takes a freed slot. Repeated events cannot let one view crowd out another. Software and research retain their separate channels.

Successful native returns update the known scan, rule, folder, watch, incident or process result before rereading saved status. Accepting that result invalidates older reads. A failed follow-up read cannot restore an older snapshot or replay the action. Partial process outcomes remain visible and receive focus after bounded status recovery.

Protection status preserves nonempty saved Watch counts while Watch is off, paused or waiting. A delayed answer uses the latest Watch state and discards results from replaced adapters. The selected Guide navigation button now keeps dark text on its light background while disabled. WebKit's contrast check caught the former light-on-light rule and passes after the selector fix.

| Check | Result |
|---|---|
| Core | 1,170 tests pass in 97 files, including the cleared-trigger regression. Core and test types pass. |
| Desktop | 2,217 tests pass in 167 files. App and QA typechecks pass. Production web build passes with the existing bundle-size warning. |
| Native | 753 library tests pass, 13 are ignored and the same three documented host-signature tests are filtered. Formatting and all-target Clippy with warnings denied pass. The known vnode case did not fail in this run. |
| Read recovery | Focused file/advisory suite: 68 tests pass. Coverage includes the shared cap, reopening, event floods, competing queued views, a lost slot, late replies, action return preservation and status failure. |
| Browser | Chromium and WebKit each pass six saved-Watch cases and six protection/setup flows across light/dark and three widths. Serious/critical axe, overflow and browser-error checks pass. |

Browser protection flows cover confirmed move/restore, program review, folder selection, monitoring controls and local model setup through demo adapters. The new status case retains saved changes while Watch is off. Unit tests also cover paused and waiting states, replacement adapters and a Watch change during a pending answer. Recovery performs reads, with no action replay. The installed app and host security settings were not changed. Changes remain uncommitted.

Full test output is `/tmp/talos-cycle80-tests.log`. Type and build logs are `/tmp/talos-cycle80-types.log` and `/tmp/talos-cycle80-build.log`. Browser evidence is in `/tmp/talos-file-status-{chromium,webkit}-final/` and `/tmp/talos-cycle80-protection-{chromium,webkit}/`. Repeatable browser checks are `apps/desktop/qa/security-assistant.ts --iteration=18` and `apps/desktop/qa/local-protection.ts`.

## Retained warnings and status recovery, 28 October 2026

An unretained file match now keeps its latest scan summary in `lastUnretainedScan`. Loading older records migrates a positive `lastScan` before another scan can overwrite it. A later clean scan, including a different scope, preserves the warning. A newer positive scan replaces the summary. The report remains bounded and excludes transient fingerprints. Review, Files, Watch and Protection status distinguish the earlier warning from the latest result. A link opens History without starting another scan or offering an action for an absent incident.

Software and research reads now coalesce source events and keep at most two unresolved requests per port and channel across views and reopening. A blocked channel cannot consume the other channel's slots. Saturated views wait before reporting timeout and resume when an old request releases a slot. Port and channel changes hide the previous source's values. Stale effects cannot start requests after unmount.

Saved times use a strict ISO instant parser. Invalid calendar days, missing zones and future observations remain unverified. Native fractions and valid numeric offsets are accepted. Future pause deadlines remain valid. Research keeps its earlier evidence visible with Needs refresh. The settings watch preserves counts while reporting an unavailable check or pause time. Future-dated Not now memory no longer suppresses an action beyond the fourteen-day window.

| Check | Result |
|---|---|
| Core | 1,169 tests pass in 97 files. Core and test types pass. The Not now boundary includes a future-time regression. |
| Desktop | Final full suite: 2,204 tests pass in 166 files. App and QA typechecks pass. Production web build passes with the existing bundle-size warning. |
| Native | 752 library tests pass, 13 are ignored and the same three documented host-signature tests are filtered. Formatting, all-target Clippy with warnings denied and the migration regression pass. The known intermittent vnode case did not fail in this run. |
| Read recovery | Tests cover event bursts, deadlines, late replies, separate channels, adapter changes, unmount and the unresolved-request cap across reopening. Research and software component tests pass with the shared reader. |
| Browser | Chromium and WebKit each pass the retained-warning and invalid/future-time flows in six layouts. History also passes 36 screenshots per engine. Serious/critical axe, overflow and browser-error checks pass. |

Native regression coverage includes immediate legacy status exposure, a clean Startup scan preserving an earlier Downloads warning, replacement by a newer Applications warning and reload persistence. UI tests cover the same historical warning with an absent latest report, status-read failure, the licence gate and the History handoff. Browser fixtures cover the retained warning and History handoff after a clean later check. Timestamp cases retain the other status sources. No host security setting or installed app was changed. Changes remain uncommitted.

Full-suite logs are `/tmp/talos-followup-20261028-core.log` and `/tmp/talos-followup-20261028-desktop.log`. Type and build logs use the same prefix with `types.log` and `build.log`. New browser evidence is in `/tmp/talos-hook-qa/`, from `apps/desktop/qa/security-assistant.ts --iteration=16` and `--iteration=17`. History evidence is in `/tmp/talos-followup-20261028-history-{chromium,webkit}/`.

## Scan capacity and readiness QA, 28 October 2026

The incident storage limit no longer blocks later file checks or reduces their file limit. At 1,000 retained incidents, existing matches can refresh. A new match that cannot be retained increments `unretainedDetections` and keeps the scan partial and limited. Review, Files, Watch and Protection status show the missing-record warning. No file action is offered without a retained incident. The warning stays visible when a later status read fails and after the licence gate closes.

Monitoring can notify about these unretained matches. Notification deduplication uses a bounded in-memory cache of opaque path/content/signature fingerprints. Repeated full scans, overlapping match sets and focused scans are covered. Fingerprints are excluded from serialization. Older saved reports default the new count to zero. Cache eviction or a monitor restart can permit another notification.

Protection status and Watch now call stale file rules update-needed and paused. The enabled monitoring preference is preserved. History gives scan and software-check results with positive detection counts warning severity. Failed events remain danger, and explicit scanner test-file detections remain notice. The Privacy copy assertion now includes the earlier clear-log error message.

| Check | Result |
|---|---|
| Core | 1,169 tests pass in 97 files. Core and test types pass. |
| Desktop | Final full suite: 2,185 tests pass in 164 files. App and QA typechecks pass. Production web build passes with the existing bundle-size warning. |
| Native | Exact final tree: 751 library tests pass, 13 are ignored and the three documented host-signature tests are filtered. Three focused regressions, formatting and all-target Clippy with warnings denied pass. |
| Browser | Chromium and WebKit each pass six stale-rule cases and six unretained-match cases. These cover three widths and both OS schemes. The later History rerun captures 36 screenshots per engine. Serious/critical axe, overflow and browser-error checks pass. |

An earlier native full run passed 750 tests and failed the known intermittent `protection::process::tests::a_moved_aside_executable_can_still_be_matched_by_its_vnode` case. Its single isolated rerun passed. The later full run above includes the final cache changes and passes. The earlier failure remains evidence of the task-port access limitation documented in the 27 October review. Process identity checks were not relaxed.

Browser fixtures verify that stale rules block scanning while offering rule update, and that unsaved matches have a visible warning without move or restore actions. Unit tests verify the current-review handoff, no scan on entry, licence-independent warning visibility and retained warning after read failure. Native tests cover capacity enforcement, refreshing existing incidents, report compatibility, private fingerprint serialization and bounded notification deduplication. QA uses demo adapters and scratch native fixtures. The installed app and host settings were not changed.

Final desktop, type and build logs are `/tmp/talos-iteration-20261028-desktop-verified.log`, `/tmp/talos-iteration-20261028-types-verified.log` and `/tmp/talos-iteration-20261028-build-verified.log`. Browser evidence is under `/tmp/talos-stale-status-{chromium,webkit}/`, `/tmp/talos-unretained-{chromium,webkit}/` and `/tmp/talos-history-iter-20261028-{chromium,webkit}/`. Repeatable checks are `apps/desktop/qa/security-assistant.ts --iteration=14`, `--iteration=15` and `apps/desktop/qa/security-history.ts`. Changes remain uncommitted.

## Unified local security history, 27 October 2026

History is a fourth workspace tab. It reads retained typed journal entries, filters by source and links file events through the same native incident reference. Current-review buttons open the existing file, software, research, watch or settings results without starting another check. Settings links to History from the activity-log disclosure.

Native records cover shared manual and background file scans, including early scan errors, per-incident detections, move and restore outcomes, partial process responses, software inventory, manual and scheduled updates, and manual and scheduled research. Counts from a failed attempt cannot be copied from an older report. Detection entries distinguish security test files. Activity/source/field combinations are validated in Rust and TypeScript. New security records stay outside automatic model scope. Explicit log exports include them.

Further review keeps skipped probes and unknown checks explicit. Batch entries count commands that never ran. Invalid or future dates and omitted log entries produce a visible history gap. Timed-out history reads have a two-request limit per journal port across reopening, with one queued refresh. A late completion cannot restore cleared evidence. A process response cannot be recorded as successful when its final save failed.

Clear completes fallible transport cleanup before replacing the journal. An injected cleanup failure leaves the log and its counters unchanged. Settings coalesces repeated clear taps and shows an error before offering retry. Model scope omits security-only day markers and normalizes mixed-day markers to the first permitted event, so excluded activity cannot change the scope's window metadata.

| Check | Result |
|---|---|
| Core | Full suite: 1,168 tests pass. Core and test types pass. |
| Desktop | Latest full suite: 2,175 tests pass. The later clear-failure regression passes with all 103 Settings/screen tests. App and QA typechecks pass. The production web build passes with the existing bundle-size warning. |
| Native | An earlier full library run passed 749 tests with 13 ignored. The final full rerun had 748 passed, one intermittent process-access failure and 13 ignored. The isolated rerun passed. Final focused checks pass: 27 journal tests, two process-reporting tests and both disposable-process integration tests. Formatting and strict all-target Clippy pass. |
| Read recovery | Tests cover coalesced source events, stale reads after clear, timeout and late completion, bounded requests across reopening, adapter replacement, unavailable or unreadable history and retained evidence after a failed refresh. |
| Browser | Chromium and WebKit each pass light/dark checks at 900 × 600 and 1100 × 760. Each captures 36 screenshots. Keyboard entry, filters, refresh, evidence details, related file activity, all current-review destinations, clearing, overflow and serious/critical axe checks pass. |

The intermittent native case is `protection::process::tests::a_moved_aside_executable_can_still_be_matched_by_its_vnode`. Temporary diagnostics reproduced `task_name_for_pid` returning Mach `KERN_FAILURE` before the path and vnode checks. The failed preview had zero matches and two unreadable processes. Successful diagnostic runs verified the expected path, vnode and audit token. Production code reports the denial as unreadable coverage. Identity checks and retry behavior were not relaxed. Temporary diagnostics were removed. This native test remains an open environmental limitation rather than a green full-suite result.

Final browser evidence is in `/tmp/talos-history-qa-final-chromium/` and `/tmp/talos-history-qa-final-webkit/`. Full-suite logs are `/tmp/talos-history-core-final.log` and `/tmp/talos-history-desktop-final.log`. The focused journal log is `/tmp/talos-history-journal-final.log`. The `journal=history` fixture passes the native parser contract. The established week and month fixtures keep their original counts. Unit tests verify that history entry and refresh make no scanner, watch-check, research or model request. Browser calls use demo adapters. Native response integration tests use disposable executables. No host software update, security setting change or installed-app replacement was performed. Changes remain uncommitted.

## Native verification follow-up, 26 October 2026

The signed review app was opened from `apps/desktop/src-tauri/target-check/release/bundle/macos/Talos Labs.app` on macOS 27.0.1. Its real 1100 × 760 window renders the light workspace, a ready ChatGPT indicator, the watch coverage warning and a direct Set up FileVault action. Security news stays collapsed. This is native window evidence rather than a browser fixture.

`fdesetup status` reports `FileVault is Off.` The app's freshly saved TL-MAC-001 result is `fail`, matching that native reading. The app and helpers pass strict deep signature verification. Saved watch, research and automatic-update preferences remain unchanged. No FileVault or other Mac security setting was changed.

After the maintainer unlocked the Mac, the native interaction checks passed. Set up FileVault opens the focused guidance without launching Settings. Open FileVault settings then opens the real System Settings FileVault pane. At 900 × 600, the recovery steps and primary button fit within the native window. The focused heading is exposed through Accessibility.

Back to review and Return to current step preserve the active read-only watcher. See if it worked keeps the step unfinished while FileVault is off. Cancel stops that watcher and restores Open FileVault settings. The connected AI panel has one Change control and no duplicate Connect prompt. Watch switches appear beside their status labels. These checks did not toggle any of them.

The window is restored to 1100 × 760, with FileVault setup ready in Review. The final native FileVault reading remains Off and TL-MAC-001 remains fail. Saved watch, research and automatic-update preferences match the baseline. No new product defect was found in this scoped native pass. FileVault enablement was not exercised. It requires the maintainer's own action.

Evidence is in `/tmp/talos-native-verification-20261026/`. `results.json` records the assertions and final state. Native screenshots include `filevault-guidance-900.png`, `state-ai-native.png`, `state-watch-native.png` and `state-review-native.png`. `settings-handoff.json` and `filevault-settings-native.json` record the real Settings landing. Return, recheck and cancel snapshots record the retained step. The earlier screen-lock interruption is resolved. The scoped control helper still refuses to act while the session is locked. This follow-up changed documentation only.

## FileVault action and two-hour review, 26 October 2026

Completed review window: 18:29:45 to 20:29:45 UTC on 26 October 2026. Cybersecurity and UI/UX agents remained active through the full two hours. Confirmed fixes and closing checks are recorded below.

The FileVault result now offers Set up FileVault beside the chat finding. It opens a focused Review card with the recovery choices and an explicit Open FileVault settings button. At 900 × 600, the button and steps fit together. Back and Return preserve the current step and any active watcher. The generic Guide me hint and button are hidden while a step owns the panel.

The rule describes FileVault password protection rather than claiming that all storage encryption is absent. Apple silicon and T2 Macs already encrypt internal storage. FileVault adds credential protection. Opening Settings does not count as enabling FileVault. Only a verified collector result can finish the step. Recovery guidance follows [Apple's FileVault instructions](https://support.apple.com/en-gb/guide/mac-help/mh11785/mac) and [Apple Platform Security](https://support.apple.com/guide/security/sec4c6dc1b6e/web).

Settings launch has a ten-second view deadline. Failed launches show manual steps and retry. A timed-out, canceled or retired launch cannot later start a watcher or record a pending restart. A successful open starts only the existing read-only check. A working card retains its guidance ownership even after giving up the transcript's live focus flag.

The palette now uses light paper surfaces, dark text, rust actions and an espresso title strip. The default remains light under a dark OS preference. Existing explicit dark tokens remain available. The contrast check covers the new shell tokens. No UI framework migration was needed for these changes.

The beginner view is the default for low and medium technical profiles. It keeps local file/software actions visible and does not mount the research feed in Review. Optional security news and technical disclosures retain the evidence. High technical profiles and Developer mode retain the detailed view. Unknown, incomplete and previously observed results remain distinct. An exact malicious-payload match keeps a clear Do not run instruction. A failed refresh labels the retained malware alert as saved evidence rather than a new detection. Recovery steps condition credential changes on whether the copy ran and could access those accounts. Saved alerts also condition replacement on the copy still being present.

Home now surfaces incomplete file and software checks even when they found no matches. File scans with interrupted status, skipped files or limits, and software reports with inventory gaps or unevaluated comparisons, get a short message and a direct review action. Existing detections retain priority. These states cannot produce the empty-alert message or disappear while the Mac settings check is running. Ten fixture regressions cover the missing-coverage branches and preserve the review routes. A separate regression verifies that a saved file alert keeps its do-not-open guidance after a later status read fails, without claiming a fresh detection.

A FileVault recheck in the fixture exposed a completion bug: the report could pass while the active watch timestamp remained null. The step now recognizes the verified report, finishes, and stops its watcher. Browser evidence confirms the fix record and settled result. Unreadable rechecks remain unverified. Focus recovery covers both Chromium's body fallback and WebKit's containing-panel fallback without stealing a question field's focus. Research connection checks also coalesce pending native work after a view timeout and across semantically unchanged settings.

Confirmed security fixes include bounded ChatGPT response reads, cancellation checks before provider work, exact FileVault status parsing, descriptor-bound inventory enumeration and recovery reads, bounded quarantine recovery enumeration, and descriptor-bound scratch cleanup. Cleanup retains its generated-directory selection rule even if a candidate changes to a regular file after validation. It verifies directory identity before descent and again before removing the parent entry. Directory iterator failures in app, Chrome and persistence inventories now produce an unavailable section instead of a successful partial list. Enumerated app and Python candidates with missing or malformed metadata leave research coverage gaps. Names are trimmed before validation, so blank names cannot enter the research inventory. Missing optional roots remain quiet. The remaining inventory path-reopen boundary is recorded in SECURITY-MODEL.

The focused FileVault walk passes 15 scenarios in Chromium and 15 in WebKit. It reports no page or console errors. Screenshots cover the inline action and focused card at 900 × 600 and 1512 × 900. Failure, timeout, cancellation, late completion and Back/Return cases use demo adapters. Both engines also pass the beginner layout at four supported window sizes in both OS schemes, with zero axe findings, overflow or browser errors. Local alerts stay reachable; news headlines and raw paths stay out of the default visible view. The separate detailed workspace matrix captures 66 screenshots per engine and reports zero axe findings, keyboard failures, overflow or browser errors.

The sustained browser walk ran five cycles per engine with a ninety-second real pause after each cycle. Chromium ran for 454,213 ms and WebKit for 455,391 ms, sequentially. Total elapsed time was 15 minutes 9.6 seconds. Navigation, retained drafts, Back/Return, canceled launches and explicit retry stayed consistent. No browser errors occurred.

A focused 900 × 600 coverage walk also passes in both engines. It opens the software review from the partial-coverage queue, stops a demo file scan with the browser clock paused, returns to Review, then opens the same saved stopped report through Review file check. Neither review action starts another scan. Optional news stays collapsed. Axe, overflow and browser-error checks pass. Evidence is under `/tmp/talos-workspace-coverage-{chromium,webkit}/`; the repeatable harness is `apps/desktop/qa/workspace-coverage.ts`.

| Check | Result on the reviewed tree |
|---|---|
| Core tests | 1,155 passed in 96 files |
| Desktop tests | 2,160 passed in 162 files, including process-stop focus, partial coverage and retained-alert regressions |
| Type checks | Core, desktop and QA pass |
| Native tests | 745 library tests and 45 integration-contract tests pass. 15 live/environment tests ignored and 3 host-signature tests excluded |
| Native formatting and all-target Clippy | Pass, with warnings denied |
| Production app bundle | Pass. Isolated arm64 review app, 21.65 MiB, with a valid ad-hoc signature |

Native exclusions are `collect::macos::apps::tests::the_real_runner_reads_a_system_binary_and_an_unsigned_file`, `watch::signals::tests::codesign_runs_with_the_separator_on_a_real_binary`, and `ai::claude_code::tests::verify_refuses_other_signers_and_unsigned_copies`. The remaining process tests use controlled children and scratch files. Contract tests cover native/catalog and action schemas.

Current evidence logs are `/tmp/talos-twohour-final-tests.log` (core), `/tmp/talos-twohour-desktop-final2.log`, `/tmp/talos-twohour-final-types2.log`, `/tmp/talos-twohour-qa-final.log`, `/private/tmp/talos-twohour-native-final4.log`, `/private/tmp/talos-twohour-fmt-final4.log`, and `/private/tmp/talos-twohour-clippy-final4.log`. Browser results are under `/tmp/talos-filevault-guidance-final2/`, `/tmp/talos-filevault-guidance-webkit-final3/`, `/tmp/talos-beginner-matrix-chromium/`, `/tmp/talos-beginner-matrix-webkit/`, and `/tmp/talos-workspace-soak-{chromium,webkit}/`.

The review bundle is `apps/desktop/src-tauri/target-check/release/bundle/macos/Talos Labs.app`. It is separate from the existing release and installed copies. The app and both helpers pass `codesign --verify --deep --strict`; all three executables are arm64. The production assets contain none of the demo settings-launch or poll-override markers. Build and artifact evidence is in `/tmp/talos-twohour-review-bundle-final5.log`, `/tmp/talos-twohour-review-signature-final.log`, and `/tmp/talos-twohour-review-manifest-final.json`. This is a local ad-hoc review build. It is not notarized.

The two-hour review used demo providers and scratch native fixtures. It did not enable FileVault, run a host malware scan, contact a live model or install a build. One existing targeted native test incidentally checked the signature of `/bin/ls`; subsequent native verification excludes that test. The native follow-up above verifies window rendering and the real System Settings handoff. Actual FileVault enablement remains an owner-run check.

## Original baseline, 15 October 2026

Date: 15 October 2026.
Build: Talos Labs v0.1, catalog 0.1.0, core 0.1.0, CIS Apple macOS 26 Tahoe Benchmark v1.0.0.

## What was tested

- The desktop app's web build in demo mode (`VITE_TALOS_DEMO=1`), where every port is backed by a core fixture. Nothing touched Tauri, the Keychain or the network. The Tauri window was not opened.
- Browser: headless Google Chrome 155.0.8059.80, driven with playwright-core (`channel: "chrome"`).
- Fixtures on the screen walk: `dev-machine`, `hardened`, `all-unavailable`, `fresh-install`. `windows-minimal` exists but is not on the walk.
- Screens: 22 (Welcome empty and filled, Overview, Findings, a free and a locked finding, Settings with Developer mode off and on, a finding with Terminal commands, Ask locked and answered, an AI explanation, a suggested order, About unlicensed and licensed, Scanning mid-scan, the Couldn't-check cards on `all-unavailable`, a finding on `all-unavailable`, Overview on `hardened` and on `fresh-install`). Each in light and dark at 1100x760 and 900x600: 88 screenshots. Axe ran on each screen in both schemes: 44 runs.
- Review lenses: visual, flows, a11y, copy, robustness, device. The device lens was a real read-only scan of this Mac (macOS 27.0.1, build 26A434, arm64).
- Four area fixers (ui, core, adapters, rust) applied the confirmed findings. This pass re-ran every check on the merged tree and closed the loose ends they flagged.

## Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | passes (core and desktop, including `qa/tsconfig.json`) |
| `pnpm -r test` | passes: 386 core tests (42 files), 260 desktop tests (20 files) |
| `cargo build` in `apps/desktop/src-tauri` | passes |
| `cargo test` | passes: 114 unit tests (2 ignored), 2 integration tests |
| `cargo clippy --all-targets -- -D warnings` | passes |
| `pnpm --filter @talos/desktop build` | passes (one pre-existing advisory about a 693 kB chunk) |
| `pnpm exec tsx qa/snap.ts --port 1438 --out qa/screenshots/after` | 88 screenshots written |
| `pnpm exec tsx qa/axe.ts --port 1438` | 0 violations, exit 0 |
| `pnpm scan` | score 48, grade poor; see below |

Before the fixers: 376 core tests, 195 desktop tests, 107 Rust tests, 10 serious axe violations, live score 42.

## Confirmed findings

All 44 confirmed findings are fixed. Area is the fixer that owned the change.

| Id | Severity | Area | Status |
|---|---|---|---|
| visual-sidebar-scrolls-away | high | ui | Fixed. `.shell` is `height: 100%`, so `.content` is the scroller and `.nav` stays put. |
| a11y-card-name | high | ui | Fixed. Cards have no `aria-label`; the badge, category, points and reason are read in order. |
| a11y-licence-feedback | high | ui | Fixed. `role="alert"`, `aria-invalid` and `aria-describedby` on the input; focus moves to the Licensed line or back to the input. |
| copy-001 | high | core | Fixed. 023 and 025 have verb titles and fail titles. |
| copy-002 | high | core | Fixed. 028 title is "Browser extensions are limited to the sites they need". |
| copy-004 | high | core | Fixed. 007, 009 and 023 steps no longer mention a command; catalog test guards it. |
| robustness-corrupt-report-blank-app | high | adapters | Fixed. `restoreReport` validates every field and returns null on any miss; the score is recomputed. |
| device-pending-update-false-positive | high | rust | Fixed. `pending_count` reads the `RecommendedUpdates` list; TL-MAC-010 passes on this Mac. |
| visual-h1-focus-ring-on-launch | medium | ui | Fixed. No focus on the launch route; `h1:focus-visible` is `width: fit-content`. |
| visual-ol-markers-misaligned | medium | ui | Fixed. `vertical-align: top` on the list links. |
| visual-aside-stretched-full-height | medium | ui | Fixed. Aside is `align-self: start`, sticky, with its own scroll. |
| visual-badge-row-vertically-centred | medium | ui | Fixed. Card is a flex column with points pinned to the bottom. |
| visual-settings-model-label-inline | medium | ui | Fixed. `.subsection > label` is block. |
| visual-nested-assistant-radios-flat | medium | ui | Fixed. Claude/ChatGPT sit in an indented `.sub-options` fieldset. |
| visual-overview-unknown-card-wall | medium | ui | Fixed. One card per reason with "Affects N checks" and a See in Findings button. |
| visual-secondary-button-and-input-borders-faint | medium | ui | Fixed. `--border-strong` on buttons and text inputs. |
| flows-001 | medium | ui | Fixed. Failed banner has Dismiss (`failure_dismissed`); the Overview duplicate is gone. |
| flows-002 | medium | ui | Fixed. Same change as visual-sidebar-scrolls-away. |
| flows-003 | medium | ui | Fixed. Severity and category filters ride on the route; Back restores them. |
| flows-005 | medium | ui | Fixed. Ask conversation and draft live in `useScan`, cleared on a new scan. |
| a11y-back-focus | medium | ui | Fixed. Back focuses the `[data-rule-id]` card the user came from. |
| a11y-scanning-focus | medium | ui | Fixed. The Scanning heading takes focus. |
| a11y-error-notices | medium | ui | Fixed. Error notices have `role="alert"`. |
| a11y-ask-focus | medium | ui | Fixed. Textarea is `readOnly` while busy and regains focus after the answer. |
| a11y-ai-buttons-focus | medium | ui | Fixed. Buttons stay mounted with `aria-disabled`; focus moves to the result heading. |
| a11y-recheck-focus | medium | ui | Fixed. Same pattern; focus moves to the recheck status. |
| a11y-copy-copied | medium | ui | Fixed. Name becomes "Copied"; a sibling `role="status"` announces. |
| a11y-settings-path | medium | ui | Fixed. Path reads "System Settings, then Network, then Firewall". |
| a11y-assistant-radiogroup | medium | ui | Fixed. Labelled nested fieldset. |
| a11y-ask-history-lost | medium | ui | Fixed. Same change as flows-005. |
| copy-003 | medium | core | Fixed. 031 title and fail title are singular sentences. |
| copy-005 | medium | ui | Fixed. Commands are headed "In Terminal" when there is no Settings path. |
| copy-006 | medium | core | Fixed. Eight verify lines reworded; catalog test rejects Terminal wording. |
| copy-007 | medium | ui | Fixed. `EVIDENCE_VALUE_LABELS` maps enum and Tri values to words. |
| copy-008 | medium | core | Fixed. 001 emits the method row only on pass. This pass also made the collector report `none` when FileVault is off. |
| copy-009 | medium | core | Fixed. Browser prompt labels follow the status (fail, review, unknown). |
| copy-010 | medium | ui | Fixed. No lock on an unknown finding. `gate.ts` unchanged. |
| copy-011 | medium | ui | Fixed. Option reads "Very. Be precise and brief." |
| robustness-recheck-no-timeout-no-cancel | medium | ui | Fixed in the UI: 60 s deadline, late results dropped, Rescan allowed while rechecking. See open items for the Rust side. |
| robustness-text-evidence-overflow | medium | ui | Fixed. `.evidence td { overflow-wrap: anywhere }`. |
| robustness-unknown-finding-shows-fix-and-lock | medium | ui | Fixed. Unknown findings show a Check again block only. |
| robustness-unknown-headline-grammar | medium | core | Fixed. Titles reworded; catalog test requires a finite verb. |
| device-backup-age-hidden | medium | rust | Fixed. Falls back to `SnapshotDates` in the Time Machine preference domain; TL-MAC-027 now fails on this Mac at 7030 hours. |
| device-browsers-not-installed | medium | rust | Fixed. Installed means the bundle exists under `/Applications` or `~/Applications`; this Mac reports Chrome and Firefox only. |

## Rejected findings

- a11y-wkwebview-tab: the WebKit behaviour is real but the shipped app is not affected as described; not verified in the Tauri window.
- a11y-live-on-mount: the live regions are built with their text already present, as claimed; the verifier judged this not a defect in the tested flows.
- robustness-evaluating-stuck: the reducer drops `collect_failed` in `evaluating`, but nothing reachable makes the engine throw.
- device-dotfiles-missed-files: `~/.pgpass` and `~/.cache/huggingface/token` exist, but the fixed file list is a documented scope decision.

## Accessibility (axe)

Final run: 0 violations across 44 screen and scheme pairs. Counts by impact: critical 0, serious 0, moderate 0, minor 0. Before the fixes the run reported 10 serious violations, mainly `label-content-name-mismatch` on finding cards across five screens and the Copy button's Copied state.

## Live scan of this Mac

`pnpm scan`, collected 2026-10-15T18:57:41Z.

- Score 48, grade poor, deducted 52, complete no, not capped by critical.
- Counts: pass 15, fail 8, review 2, unknown 6, not applicable 0.
- Failing: TL-MAC-001 (disk not encrypted), TL-MAC-002 (firewall off), TL-MAC-003 (stealth mode off), TL-MAC-011 (App Store auto-update off), TL-MAC-014 (admin account), TL-MAC-027 (last backup 7030 hours ago), TL-MAC-029 (six SSH keys without a passphrase), TL-MAC-031 (two tokens in `~/.npmrc`).
- Review: TL-MAC-017 (minimum password length 4), TL-MAC-023 (16 background items).
- Unknown: TL-MAC-018, 019, 020, 021, 022 (`permission_denied`: netstat returns an empty socket table in an unsigned build), TL-MAC-028 (`needs_full_disk_access`; 2 browsers installed, 0 broad-access extensions found).
- Sections unavailable: listeners, remoteAccess, fileSharing.

Change from the baseline score of 42: TL-MAC-010 no longer reports a phantom pending update (+8), TL-MAC-027 now measures the backup age instead of giving up (-2). TL-MAC-001 no longer shows a contradictory "Encryption method: filevault" row.

## Extra changes in this pass

- `apps/desktop/src-tauri/src/collect/macos/disk_encryption.rs`: `method` is `none` when FileVault is off, with a unit test. Confirmed by running `target/debug/talos-collect` directly.
- `packages/core/src/rules/macos/tl-mac-027.ts`: explanation no longer says the check gives up when the disk is unplugged.
- `docs/archive/DESIGN.md`: backup and browser collector sources, the 023 fail-title example, the unknown-finding note in the free tier, filters on the route, the Dismiss and Rescan-while-rechecking transitions, the recheck deadline, the ENOENT note for browser data dirs, and the status-aware browser prompt labels.
- `docs/RULES.md`: TL-MAC-027 row describes the `SnapshotDates` fallback.
- `docs/design/SECURITY-DETAILS.md`: Defaults row names the Time Machine `Destinations` read; the file inventory lists the browser bundle metadata stat.

## Open items

- No `cancel_section` Tauri command and no AbortSignal through `collectSection`. The UI deadline restores control, but a hung collector thread runs on until it returns.
- `App.tsx` has no error boundary around `<Screen />`. The store fix removed the known trigger; a future render throw would still blank the window.
- `report_store.rs` writes `last-report.json` in place. A crash mid-write leaves a partial file, which serde rejects, so the app boots without a report rather than blank.
- `computeScore` in `packages/core/src/engine/score.ts` pairs `rules[i]` with `results[i]`; the contract is implicit.
- Catalog version stays 0.1.0 although several rule texts changed.
- `tl-mac-018` step 1 mentions `lsof` in Terminal and shows with Developer mode off. Self-contained, left as is.
- `cargo fmt --check` reports pre-existing diffs in `src/bin/talos-collect.rs`; rustfmt is not enforced.
- The Firefox `profiles.ini` read reports `needs_full_disk_access` on this Mac when run from a shell (pre-existing).
- Reviewer artefacts under `apps/desktop/qa/scratch/` and `apps/desktop/qa/screenshots/copy/texts.json` are stale (git-ignored, not in `pnpm test`).
- Not exercised: the Tauri window, the real browser launch for AI help, and booting the live app with a corrupt `last-report.json`.
- A vite process on port 1420 (pid 76323, started 17:52 today) was running before this pass and was left alone.

## How to reproduce

See `apps/desktop/qa/README.md` for the URL parameters and the demo adapters.

```sh
cd <repository>
pnpm -r typecheck
pnpm -r test
(cd apps/desktop/src-tauri && cargo build && cargo test && cargo clippy --all-targets -- -D warnings)
pnpm --filter @talos/desktop build
cd apps/desktop
VITE_TALOS_DEMO=1 pnpm exec vite --strictPort --port 1438 > /tmp/talos-demo-1438.log 2>&1 &
pnpm exec tsx qa/snap.ts --port 1438 --out qa/screenshots/after
pnpm exec tsx qa/axe.ts --port 1438 > /tmp/axe.json
kill %1
cd ../.. && pnpm scan
```

Both QA scripts start their own server when nothing answers on the port, so the manual vite line is optional.

## Screenshots

- After: `apps/desktop/qa/screenshots/after/` (88 files, `<screen>-<scheme>-<width>.png`).
- Baseline before the fixes: `apps/desktop/qa/screenshots/baseline/`.
- Both directories are git-ignored.

# Round two

Date: 15 October 2026.
Build: Talos Labs v0.1, catalog 0.2.0, core 0.1.0, CIS Apple macOS 26 Tahoe Benchmark v1.0.0.

Round two reviewed the tree that round one left behind with the same six lenses. The reviewers raised 43 findings; the verifier confirmed 27 and rejected 16. Four area fixers (core, ui, rust, adapters) applied the confirmed findings and the nine mandated hardening items in parallel; this pass re-ran every check on the merged tree, closed the loose ends the fixers flagged outside their own areas and wrote this section.

## Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | passes (core and desktop, including `qa/tsconfig.json`) |
| `pnpm -r test` | passes: 398 core tests (42 files), 295 desktop tests (20 files) |
| `cargo build` in `apps/desktop/src-tauri` | passes |
| `cargo test` | passes: 128 unit tests (2 ignored), 2 integration tests |
| `cargo clippy --all-targets -- -D warnings` | passes |
| `pnpm --filter @talos/desktop build` | passes (same advisory about a 697 kB chunk) |
| `pnpm exec tsx qa/snap.ts --port 1442 --out qa/screenshots/round2` | 96 screenshots written |
| `pnpm exec tsx qa/axe.ts --port 1442` | 0 violations, exit 0 |
| `pnpm scan` | score 48, grade poor; see below |

Round one ended at 386 core tests, 260 desktop tests, 114 Rust tests and 88 screenshots.

## Confirmed findings

All 27 confirmed findings are fixed. Every one was rated low. Area is the fixer that owned the change.

| Id | Area | Status |
|---|---|---|
| copy-013 | core | Fixed. 004 title is "Only apps from known developers can open"; fail title "Apps from unknown developers can open". |
| copy-014 | core | Fixed. 018 carries `sudo lsof -nP -iTCP -sTCP:LISTEN` in `commands`; step 1 names no tool. |
| copy-015 | core | Fixed. 030 carries `chmod 700 ~/.ssh` and `chmod 600 <key>` in `commands`; the steps refer to them by position. |
| copy-016 | core | Fixed. 028 summary is one action, the Settings path is gone (the permission card already has the Full Disk Access button) and the evidence label is "Extensions found with access to every site". |
| copy-017 | core | Fixed. 017 summary is "Use a login password of 15 or more characters."; `pwpolicy` sits in an optional step marked advanced. |
| copy-018 | ui | Fixed. Scanning counter reads "N of 17 areas done". |
| copy-019 | ui | Fixed. Settings says "File names, folder paths and file contents never leave this Mac."; the assistant card and Welcome say "never file names, paths or passwords". |
| copy-020 | ui | Fixed. About names the Explain buttons as the one thing that sends results out. |
| copy-021 | core | Fixed. 029 says "At least one of yours is stored with no passphrase". |
| copy-022 | core | Fixed. 027 no longer describes the check's own mechanics. |
| copy-025 | ui | Fixed. FixCard heads the path with its first segment, so 011 reads "In App Store". |
| a11y-ask-counter | ui | Fixed. The counter is not live; a hidden `role="status"` says "Fewer than 100 characters left" only under the threshold. |
| a11y-remove-key-focus | ui | Fixed. Focus moves to `#api-key` after Remove. |
| a11y-group-count-heading | ui | Fixed. Group heading name is "Needs fixing, 9 items" (verified in Chrome). |
| robustness-explanation-cache-survives-recheck | ui | Fixed. `recheck_done` keeps explanations of findings that do not read the rechecked section and drops the rest and the order; `cacheRef` is pruned to match. |
| robustness-model-id-unbounded | ui | Fixed. `MAX_MODEL_ID_LENGTH = 64` lives in `src/settings`; `parseSettings` falls back to the default beyond it, both inputs have `maxLength`, both notices name the limit. The parser cap was added in this pass. |
| device-admin-ghost-count | rust | Fixed. `humanAdminCount` counts members that resolve in `dscl . -list /Users UniqueID` to uid 500 or more; falls back to the name filter if the listing fails. This Mac now reports 1. |
| device-keystone-empty-plist | rust | Fixed. A plist with neither `Program` nor `ProgramArguments` is skipped; this Mac goes from 16 background items to 13. |
| device-firefox-fda-text | core | Fixed. 028 names Firefox beside Chrome, Brave, Edge and Arc; this pass updated the docs, the `browsers.rs` header and added `Library/Application Support/Firefox` to `PROBE_DIRS`. |
| flows-006 | ui | Fixed. Same change as robustness-explanation-cache-survives-recheck; the rechecking state carries `explain`, so the explanation on screen does not blank. |
| flows-009 | ui | Fixed. `collecting.previous` holds the ready state a Rescan interrupted; a cancelled Rescan returns to it with a notice and keeps the explanations and the Ask conversation. |
| flows-010 | ui | Fixed. Cancel sits in the Scanning header, is disabled once pressed and reads "Cancelling". |
| visual-passed-list-underline-gap | ui | Fixed. The underline is on `span.passed-title` only. |
| visual-empty-groups-no-spacing | ui | Fixed. 24 px between stacked groups (16 px collapsed into the existing margins and changed nothing). |
| visual-passed-empty-copy-mentions-filters | ui | Fixed. "No checks passed." with no filter; one "Nothing matches these filters. Show everything" line when a filter hides every group. |
| visual-scanning-cancel-below-fold | ui | Fixed. Same change as flows-010; Cancel's bottom edge is at 72 px at 900x600 and `harness.ts` fails the walk if it drops below the fold. |
| visual-command-row-copy-position | ui | Fixed. `.command` is a grid; Copy and the "Prompts for input" note sit in the same place on every row. |

## Rejected findings

Sixteen findings were rejected: copy-012, copy-023, copy-024, a11y-badge-aria-label, robustness-no-score-copy-without-permissions, robustness-cancel-shows-two-notices, robustness-prompt-contradicts-itself-on-null-score, robustness-last-loaded-dropped-when-scan-starts-first, device-dev-build-hides-listeners, flows-004, flows-007, flows-008, flows-011, flows-012, flows-013, visual-no-score-copy-points-below. Eight were already fixed in round one, four misstated the text or the mechanism, and four describe behaviour that is documented or out of scope (unsigned builds, the web-only history stack, the demo recheck, minute-resolution timestamps). Nothing was changed for them.

## Mandated hardening

- Error boundary: `apps/desktop/src/components/ScreenErrorBoundary.tsx` wraps `<Screen />` in `App.tsx`. The card has a heading that takes focus, one sentence, a Rescan button and an Open Settings link, and resets when the route changes. `App.test.ts` throws inside About and asserts the card, the focus, the nav and the recovery.
- Atomic report write: `report_store.rs` `write_private` writes `.<name>.<pid>-<seq>-<nanos>.tmp` in the same directory with `create_new` and mode 0600, flushes, fsyncs and renames over the target; the temp file is removed on any error. Licence writes share it. Unit tests cover two saves, a blocked rename and distinct temp names.
- Recheck cancel, Rust: `AppState` holds two flags. `cancel_scan` sets both; the new `cancel_section` sets the recheck flag only, so a Rescan that aborts the old recheck cannot stop the new scan. `collect_section` takes the state, clears its flag on entry, checks it before every command and after collecting, and rejects with `"cancelled"`. Tests in `commands.rs` and `collect/mod.rs`.
- Recheck cancel, adapter and hook: `collectSection(key, { signal })` on the port (`CollectSectionOptions`, optional second parameter). The Tauri adapter rejects at once on an aborted signal, otherwise races the command against the signal, invokes `cancel_section` on abort, rejects with `cancelled` and drops a late answer. The demo adapter honours the signal too. `useScan` aborts the recheck at the 60 s deadline and when a Rescan starts. The adapters fixer had wired the abort to `cancel_scan`; this pass switched it to `cancel_section` for the reason above, with the tests updated.
- `computeScore` looks up severity by `ruleId`; a new test shuffles the results and reorders the rules and fails against the old index-based code.
- `MACOS_CATALOG_VERSION` is 0.2.0; `docs/RULES.md`, `catalog.test.ts`, `evaluate.test.ts` and the engine snapshot follow. The sample reports in `src/app/testing.ts` and `src/adapters/test-fixtures.ts` say 0.2.0 too.
- 018 `lsof` moved into `commands` (needs admin) and the step reworded; catalog tests now also assert that no fix summary names a Terminal tool and no step spells out a program that `commands` already carries.
- `apps/desktop/qa/scratch/` is empty and `qa/screenshots/copy/texts.json` is gone. `snap.ts`, `axe.ts`, `README.md`, `baseline/` and `after/` are untouched.
- `windows-minimal` is on the walk as `overview-windows-minimal` and `findings-windows-minimal`; `qa/README.md` lists them.

## Accessibility (axe)

Final run: 0 violations across 48 screen and scheme pairs (24 screens, light and dark). Counts by impact: critical 0, serious 0, moderate 0, minor 0. Exit 0.

## Live scan of this Mac

`pnpm scan`, collected 2026-10-15T19:38:26Z.

- Score 48, grade poor, deducted 52, complete no, not capped by critical. Catalog 0.2.0.
- Counts: pass 15, fail 8, review 2, unknown 6, not applicable 0.
- Failing: TL-MAC-001, 002, 003, 011, 014, 027 (7031 hours), 029 (six keys), 031 (two tokens in `~/.npmrc`). Same eight ids as round one.
- Review: TL-MAC-017 (minimum length 4), TL-MAC-023 (13 background items, was 16).
- Unknown: TL-MAC-018 to 022 (`permission_denied`, unsigned build) and TL-MAC-028 (`needs_full_disk_access`; Chrome and Firefox both listed as not checked).
- Evidence changes: TL-MAC-014 now shows "Administrator accounts: 1" (was 2); TL-MAC-023 lost the two Keystone tombstones and `SessionManagerPlugin`.

## Extra changes in this pass

- `apps/desktop/src/adapters/tauri-system-state.ts` and its test: recheck abort invokes `cancel_section` instead of `cancel_scan`.
- `apps/desktop/src/settings/index.ts`: `MAX_MODEL_ID_LENGTH` and the parser cap, with a test; `Settings.tsx` and `screens.test.ts` import the constant from there.
- `apps/desktop/src-tauri/src/capabilities.rs`: `Library/Application Support/Firefox` in `PROBE_DIRS` before the Safari fallback. `collect/macos/browsers.rs` header names Firefox.
- `docs/archive/DESIGN.md`: accounts and persistence sources, Firefox behind Full Disk Access, section 7 transitions (cancelled Rescan, `collectSection` signal, surviving explanations, `explain` on rechecking), `report_store.rs` line, the command surface with `cancel_section`, the two-flag paragraph, the out-of-scope line.
- `docs/design/SECURITY-DETAILS.md`: Dscl row, the plist rule, Firefox, `cancel_section` in the command list.
- `docs/DEVELOPMENT.md`: `cancel_section` and the rejection strings, Firefox in the Full Disk Access note.

## Open items

- Closed from round one: `cancel_section` and the AbortSignal, the error boundary, the atomic write, `computeScore` keyed by id, the catalog version, 018 `lsof`, the stale reviewer artefacts.
- `cargo fmt --check` reports 264 hunks across most Rust files, not only `talos-collect.rs` as round one said. rustfmt is not part of the gate.
- The `windows-minimal` Overview says "Nothing could be checked. Every area was out of reach" although every rule on that fixture is not applicable rather than unavailable. Noted by the ui fixer, left as is.
- `resolveModel` in `src/adapters/explainer-shared.ts` does not check the id length itself. Stored ids are capped by `parseSettings`, so nothing in the app reaches it with a long id.
- The Firefox probe directory and the real `cancel_section` round trip were not exercised on a Firefox-only machine or in the Tauri window; unit tests cover both sides separately.
- Not exercised: the Tauri window, the real browser launch for AI help, booting the live app with a corrupt `last-report.json`.
- `pnpm scan` from a shell still reports listeners, remoteAccess and fileSharing as `permission_denied` (unsigned build; documented trade-off) and both browsers as `needs_full_disk_access`.
- The vite process on port 1420 (pid 76323) was left alone. The demo server this pass started on 1442 was stopped.

## Screenshots

- Round two: `apps/desktop/qa/screenshots/round2/` (96 files, `<screen>-<variant>-<scheme>-<width>.png`).
- Round one after and baseline sets are unchanged. All three directories are git-ignored.

# Mineral restyle

Date: 16 October 2026.
Build: Talos Labs v0.1, catalog 0.2.0, core 0.1.0, CIS Apple macOS 26 Tahoe Benchmark v1.0.0.

The app was restyled to the Mineral design kit (`Talos-Labs-Mineral-Design-Kit-v1`, token mapping in `docs/design/DESIGN-MINERAL.md`). Three fixers (guided, expert, rust) applied the parity, clean-copy, a11y-structure and mandated items. This pass re-ran every check on the merged tree, read the screens against the kit prototype and closed what was left.

## What was compared

- The demo build (`VITE_TALOS_DEMO=1`, port 1490) against the kit prototype (`app/index.html?screen=…&theme=…&width=…`) for welcome, plan, single, batch, show, permission, paywall, end, overview, findings, finding, settings and ask, in light and dark at 1100x760 and 900x600. Prototype captures are in `apps/desktop/qa/scratch/kit-final/` (52 files, git-ignored).
- Screens read in this pass: Overview, Findings, the free firewall finding, Settings, the guided plan, batch confirm, working and done, show, permission (bundled and `bundled=0`, before and after "Show me where"), paywall and the partial end screen, light and dark at both sizes.

## Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | passes (core and desktop, including `qa/tsconfig.json`) |
| `pnpm -r test` | core 49 files, 444 tests; desktop 51 files, 475 tests (was 464) |
| `cargo build`, `cargo test`, `cargo clippy --all-targets -- -D warnings` | build clean; 185 passed, 4 ignored; clippy clean |
| `pnpm --filter @talos/desktop build` | builds; the 841 kB chunk warning is unchanged |
| `pnpm exec tsx qa/snap.ts --port 1490 --out qa/screenshots/mineral-final` | 392 screenshots (244 expert, 148 guided), exit 0 |
| `pnpm exec tsx qa/axe.ts --port 1490` | 0 violations across the expert walk in both schemes; no `region` on scanning |
| `pnpm scan` | exit 0; score 48, grade poor, 15 pass, 8 fail, 2 review, 6 unknown |
| Real app | port 1420 was held by the maintainer's instance, so `src-tauri/target/debug/talos-desktop` ran directly for 20 s: empty log, no panic, killed afterwards |

## Confirmed from the fixers' reports

- Guided: the progress bar fills from `progress.done` and carries `aria-label="Check-up progress"`; the status line uses the static 7 px dot; the batch working step is title plus "Waiting for macOS"; the batch done step has no mark; the end screen is one 15 px row per group with a 13 px item list, no mark, and the new unread titles ("I couldn't check your Mac." / "Nothing to fix in what I could check."); the question, permission and show steps have one body paragraph and no muted card; the welcome columns are one paragraph each; `.guided` is the `main`.
- Expert: the Next three fixes rows are title, meta line with the cost word, text-only severity tag and chevron, no inline button; the locked AI card is one line plus the licence field with Activate and "Buy a licence"; the finding head is badge plus "Network · CIS 2.2.1"; the fix card shows "About two minutes · No side effects" and folds the manual route; Settings rows have descriptions, `<small data-status>` permission words and a strong plus small licence row; Ask pairs turns into one exchange card; scanning is wrapped in `main.screen-host`.
- Rust: `Capabilities.bundled` from `current_exe()`; `toCapabilities` in core defaults a missing value to `true`; `bundled=0` in the demo adds the development-build paragraph on the guided permission step (watching state only) and under the Full Disk Access row in Settings. Confirmed on screen in both schemes and sizes.

## Fixed in this pass

- `apps/desktop/qa/harness.ts`: `guided-end-unreadable` waited for "Nothing needs fixing." and timed out; it now waits for "I couldn't check your Mac." (the guided fixer's new title on `all-unavailable`). The `I couldn't check N areas.` row check is unchanged.
- `apps/desktop/src/styles/guided.css`: the guided paywall hid the Activate button but not the "Buy a licence" link, so the link wrapped onto two lines beside a short input and duplicated the step's own buy button. The guided variant now hides the Activate button, the Buy link and the caption together; the field is the 320 px input under the button, as in the kit. The expert licence field is untouched.

## Remaining differences from the prototype

- Overview rows at 900x600 wrap the meta line ("+20 points when fixed" plus the cost word) to two lines in the 324 px column; the kit shows one small line because it has no cost word. The Overview also keeps the locked AI card and its field, which the kit does not show; at 900 the Activate button and Buy link wrap under the input.
- The end screen's unreadable row stays the sentence "I couldn't check 1 area." (15 px, no small part) rather than the kit's "I couldn't check · 1 area" split, to keep the string and test id.
- The reads disclosure on the guided welcome keeps the welcome title and body while open; the kit swaps them for "What Talos Labs checks."
- The finding page keeps separate "What was found", "Why it matters" and "Done it?" cards, a filled "Turn on…" button with its icon and the "macOS will ask for your password." aside; the kit merges the evidence and why cards and uses an outlined button.
- Button labels kept as strings: "Rescan" (kit "Check again"), "Open Full Disk Access" and "Open Automation settings" (kit "Open Settings" and "See details").
- `qa/scratch/expert-measure.ts` still references `.detail-check`, which no longer renders; scratch is git-ignored.
- Not exercised: the Tauri window beyond the 20 s launch, the real browser launch for AI help, `cargo fmt --check`.

## Screenshots

- `apps/desktop/qa/screenshots/mineral-final/` (392 files, `<screen>-<scheme>-<width>.png`), captured after both fixes above; the guided set was re-shot after the paywall change.
- Permission step with `bundled=0`: `apps/desktop/qa/scratch/final-bundled/` (16 files). Paywall after the fix: `apps/desktop/qa/scratch/final-paywall/` (4 files). Kit prototype: `apps/desktop/qa/scratch/kit-final/`. All scratch directories are git-ignored.
- the maintainer's vite process on port 1420 (pid 94832) was left alone. The demo server this pass started on 1490 was stopped.

## Warmth and urgency

Final check of the warmth pass (docs/design/DESIGN-WARMTH.md) after both implementers finished: the guided end screen back to labelled groups of 44 px rows with a "Do this next" card and an urgency line, and the moodboard's gradients and grain on the canvas, hero bands, primary buttons, progress fill and score ring.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | clean (core, desktop incl. qa) |
| `pnpm -r test` | core 50 files, 450 passed; desktop 51 files, 479 passed |
| `cargo build && cargo test && cargo clippy --all-targets -- -D warnings` (src-tauri) | 186 passed, 4 ignored; clippy clean |
| `pnpm --filter @talos/desktop build` | built; the 847 kB chunk warning is pre-existing |
| `pnpm exec tsx qa/snap.ts --port 1493 --out qa/screenshots/warmth` | 392 shots, exit 0, run twice (before and after the token fix below) |
| `pnpm exec tsx qa/axe.ts --port 1493` | first run: 5 serious `color-contrast` on `.badge-medium` in dark; after the fix 0 violations |
| `pnpm exec tsx scripts/contrast.ts` | all pairs pass after the fix; the script now follows source order (see below) |
| `pnpm scan` | exit 0 (listeners, remoteAccess and fileSharing unavailable, unsigned build) |
| Real app | port 1420 held by the maintainer's vite (94832) and app (61487); `src-tauri/target/debug/talos-desktop` ran directly for 20 s, empty log, no panic, killed |

### Fixed in this pass

- `apps/desktop/src/styles/tokens.css`: the warmth `:root` block re-declares `--fg-tertiary`, `--notice-fg`, `--sev-medium-fg` and `--grade-fair` for light, but it sits after the dark `@media` block, so dark inherited the light values (`#785a37` on `#312723` is 2.29:1). The dark warmth block now restates the dark values (`#af9788`, `#e3c48b` x3). Computed styles confirmed in both schemes.
- `apps/desktop/scripts/contrast.ts`: it tagged each `:root` block light or dark and merged light into dark only where dark had no value, which hides the cascade bug above. It now applies every unscoped block to both schemes in source order, so the same bug would fail 13 pairs. `src/styles/CONTRAST.md` regenerated.

### Read on screen

Welcome, plan, end partial, end all done, batch confirm, show, paywall, Overview, Findings, a finding and Settings, light and dark, 1100x760 and 900x600, in `apps/desktop/qa/screenshots/warmth/`. Canvas carries the sand to clay gradient with grain, the spiral and horizon sit on welcome and end only, primaries and the progress fill use the accent gradient, the score ring is the gradient arc on `--ring-track`, cue bars appear on failing critical and high rows and on the high "Do this next" card; cards, inputs, sidebar and strips are flat paper. Group labels and links on the canvas are 13 px `--fg-secondary`, measured at 4.85:1 on the darkest grain point in light and 9.37:1 in dark.

### Open

- Fixed after the pass: the all-done end screen on `dev-machine` showed a "Do this next" card for the low, left-alone TL-MAC-014 next to "Your Mac is in good shape." `nextAction` now raises a left-alone rule only when it is critical or high (spec 6b updated; core 451 tests, desktop 479, guided walk 148 shots re-run in `qa/screenshots/warmth`).
- A rule with neither a fix nor a pane gets a fourth label, "Details", which the spec does not list.
- The hover fill on the first end-screen row in some shots is a capture artefact (mouse left over the last link).
- `--fg-tertiary` is held to a 3:1 floor on the canvas in `scripts/contrast.ts`; it is used for icons and 11 px tags only, not checked here.
- Not exercised: the Tauri window beyond the 20 s launch, `cargo fmt --check`.
- The demo server on 1493 was stopped. No git commands were run.

## Menu bar watch

Date: 17 October 2026. Round for the menu bar watch (`docs/design/DESIGN-WATCH.md`): the tray item and the 320 px window, the Rust watch loop, the "something seems fishy" guided flow, the Watch section in Settings, the kill-switch rewrite of the two AI providers, and the ACL manifest over the app commands. Demo mode only for the screens; the Rust side by its own tests. Nothing in this round runs a catalogue action, writes a LaunchAgent, starts a sign-in or touches `~/.claude`, `~/.codex` or the Keychain on this Mac; live checks are read-only probes; at most one dev-build banner, under Terminal's name. The result cells below are from the run on the final tree; the rows not run in this pass say so.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | Clean (`tsc --noEmit` on the app and on `qa/tsconfig.json`). |
| `pnpm -r test` (repo root) | Core 60 files, 613 tests, all passed. Desktop 72 files, 811 tests, all passed. |
| `cargo test` (apps/desktop/src-tauri) | Lib 361 passed, 8 ignored. Integration tests 24 passed, 2 ignored (`watch_live` and `smoke` stay ignored). |
| `cargo clippy --all-targets -- -D warnings` (apps/desktop/src-tauri) | Clean. |
| `pnpm exec tsx scripts/contrast.ts` (apps/desktop) | "all pairs pass". |
| `pnpm exec tsx qa/axe.ts --only ai` | 0 violations, exit 0. |
| `cargo fmt --check` (apps/desktop/src-tauri) | Failed on 30 files, all touched or created on this branch (`main` was fmt-clean for the same files). `cargo fmt` was run on the final tree; the check is clean, and clippy and `cargo test` were re-run after it. CI does not run fmt. |
| `pnpm exec tsx qa/snap.ts --only watch --out qa/screenshots/watch` (port 1430) | 114 shots, exit 0, no layout warning. |
| `pnpm exec tsx qa/axe.ts --only watch` | 10 violations, 0 serious or critical: `page-has-heading-one` (moderate) on the five 320 px window states in both schemes. The window is a status surface with one status line and no heading by design (DESIGN-WATCH.md section 5). |
| `pnpm exec tsx qa/snap.ts --out qa/screenshots/watch-full` and `qa/axe.ts` (all four walks) | Not run in this pass; the watch walk only. |
| `TALOS_CHATGPT_OFF=yes cargo build` and `TALOS_CLAUDE_PLAN_OFF=0 cargo build`, then a plain `cargo build` | Not run in this pass. The `offered()` unit tests ran under the plain build as part of `cargo test`. |
| `cargo test fetch_downloads_verifies_and_reports_the_version -- --ignored` (throwaway app-data dir) | Not run in this pass. |
| Real app (`pnpm desktop`, 60 s) | Not run in this pass. No catalogue action, LaunchAgent, sign-in, Keychain item or banner was touched on this Mac. |

### Fixed in this pass

- The apply commands check the catalogue table before the plan runs (`commands::take_single`): a `TL-MAC-*` plan handed to `watch_action_apply`, or a `watch.*` plan handed to `fix_apply`, is refused with `not_in_catalog` and nothing runs; a Rust test pins both directions.
- The four listing-derived counts (`sig.persistence_new`, `sig.persistence_unsigned`, `sig.persistence_in_temp_or_hidden`, `sig.listener_new_ports`) keep a baseline of 0 after "This is fine", "Yes, that was me" and the 24 h accept, so an acknowledged item no longer returns as a "1 to 0" change for a further day.
- The three persistence counters count as one pair signal (`signals::pair_group`, `pairGroup` in core): a lone unsigned or dot-folder item is "something to look at" and does not notify; a second listing (a manual DNS server, a new listener) makes it act now.
- A noise hold (a Talos fix, a validly signed persistence change) lasts one cycle; it no longer hides a change on every later cycle, and a held change never reaches the 24 h accept.
- A person-triggered refresh (acknowledge, answer, snooze) bypasses the two-cycle hysteresis and the 60 s manual guard, so "This is fine", "Yes, that was me" and "Not now" clear the act-now state at once; `refresh_requested` is now read by `run_once`.
- The notification candidate is the first item that is neither gated nor snoozed, and gated and snoozed items sort after the others, so a corroborated gate notifies for the corroborating item.
- "Not now" caps act now unless the unsnoozed signals justify it on their own, covers the listing's siblings, and the declined item sorts last; `DemoWatch.snooze` mirrors it and the harness warning is gone.
- The 24 h accept skips a snoozed signal, an open gate, a held change and a stand-alone flip in the bad direction (SIP, Gatekeeper, XProtect, a hidden account), which wait for the person.
- `sig.resolvers`, `sig.established_count` and `sig.backup_age_days` have no kind (Rust and `SIGNAL_KIND`): no item, no headline; the window renders the top item only when the rating is not calm.
- The notification body carries a full stop between the headline and the tail: "A new program started running on its own. Open me to see what experts suggest."
- The tray tooltip rounds the elapsed time like the window (`relative-time.ts`): to five minutes, hours from 90 minutes, never "1 hour".
- The expert Welcome's watch sentence is third person ("It also keeps an eye on your settings from the menu bar."); the guided `WELCOME.body` keeps the spec's first-person sentence.
- With the watch off, closing the main window ends the process (`tray::close_action`), since the hidden `watch` window would otherwise keep it alive with a Dock icon and no window.
- `capabilities/default.json` grants `core:window:allow-internal-toggle-maximize`, so the title-strip double-click zoom works again; `tests/capabilities_contract.rs` pins the four core permissions.
- Docs: SECURITY-MODEL counts four plugins (the opener, Rust-only), drops "per provider" from the daily cap, names `tray::on_second_instance` as the no-logging target and lists the fourth core permission; DESIGN-WATCH lists `watch/settings.rs` and `watch/types.rs`, drops "per provider", and records the listing-level rules and the close-on-watch-off in section 11 (notes 32 and 33); `qa/README.md` records the clean run.

### Read on screen

Folder `apps/desktop/qa/screenshots/watch/`, 114 shots: the five window states at 320 px wide and each state's own height from `tray.rs` `window_height` (170 first run, 150 calm and unreadable, 280 look, 360 act) in both schemes, the end screen's act-now card, the gate, the seven noticed headlines, disconnect and its wired variant, stop and its no-entry variant, eradicate, experts with the ransom and model variants, recover and its wired variant, the end screen after "Not now", Settings' Watch section and the guided welcome, light and dark, 1100 and 900 wide for the main-window shots. Read: one primary per fishy screen and at most one link; a source line under every body that suggests an action; the window's status word and icon together; the `act` window fits the 360 px window with "See what to do" and both footer links visible; "Checked 10 minutes ago" under the status word (the tooltip now says the same); "I couldn't check 3 areas" on `unreadable`; no password field anywhere; no program name, port or path outside the Details disclosure; after "Not now" the end screen reads "Nothing needs fixing." with no act-now card.

### Open

- The `page-has-heading-one` axe note on the 320 px window (moderate, by design; see the table).
- The three rows marked "Not run in this pass" above: the four-walk harness, the kill-switch builds and the 60 s real-app run.
- Only on a real Mac, unsigned build (DESIGN-WATCH.md section 9): tray tinting in light and dark, placement under the icon on both displays, hide on blur, the click-while-open case, Cmd+Q through the custom item, sleep and wake ticks, `networksetup -setairportpower` privilege, `launchctl bootout` on a real agent, notification delivery under the Terminal identifier. Not exercised in this round unless the result cell says so.
- Only on a Developer ID build: the socket table signals, notifications under the app's own name, click-through to the noticed screen.
- The demo server port used by this round was stopped. No git commands were run.

## Iteration 4, build A: playful and the activity timeline

Date: 17 October 2026. Final check of build A of iteration 4 (`docs/archive/DESIGN-ITERATION-4.md`): DESIGN-PLAYFUL (TASKS #21, the motion vocabulary, `app/motion.ts`, `CountUp`, `qa/motion.ts`) and DESIGN-AGENT part A (TASKS #23, `packages/core/src/activity/`, `apps/desktop/src/activity/`, the rows on the guided step frame). Another session was editing the licence gate in the same checkout, so the files listed under "Deferred" were not touched by this build. Demo mode only for the screens; no fix, no admin command, no git command, nothing in `src-tauri` changed. Result cells are from the run on the final tree.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Clean (core, desktop including `qa/tsconfig.json`). |
| `pnpm -r test` | Core 62 files, 647 passed. Desktop 87 files, 964 of 965 passed; `pnpm -r` exits 1 on the one failure: `src/guided/useGuided.steps.test.ts` > "the third Later asks instead of retiring > 'Ask me again' mid-run for a rule accepted on an earlier step proposes it again after the person's place" (expects `phase.index` 0, gets 1, line 787). That test and `guided/actions.ts` are the other session's uncommitted accept-flow edits and touch none of this build's files; left alone. |
| `cargo test` (apps/desktop/src-tauri) | Lib 376 passed, 8 ignored. Integration 24 passed, 2 ignored. Untouched by this build. |
| `cargo clippy --all-targets -- -D warnings` | Clean. |
| `pnpm exec tsx qa/snap.ts --port 1496 --out qa/screenshots/iteration4-a` | Exit 1 after 276 shots (the expert walk and the guided walk to `guided-batch-confirm`): `harness.ts:783` waits for `.guided-status` "Waiting for macOS" on `guided-batch-working`, and `BatchStep` now draws the activity rows there (DESIGN-AGENT 2a). `harness.ts` is the other session's file; the edit is listed under "Deferred". The rest was captured with a scratch copy of `snap.ts` that logs a failed visit and carries on (`qa/scratch/it4a/snap-tolerant.ts`, git-ignored): guided 144, ai 168, watch 130, accept 40, `guided-batch-working` the only failed visit, no layout warning. The two working steps were then captured by `qa/scratch/it4a/capture-working.ts`, which waits for the "your password" row instead: `guided-batch-working` and `guided-fix-working`, both schemes, both widths. 738 shots in the folder, all from this run. |
| `pnpm exec tsx qa/axe.ts --port 1496` | Exit 1 at the same visit, nothing printed. Per walk with the scratch copy (`qa/scratch/it4a/axe-tolerant.ts`): guided 0 violations (`guided-batch-working` skipped), ai 0, accept 0, watch 10 moderate `page-has-heading-one` on the five 320 px window states (by design, as in the watch round). Expert 0 violations; its first run (straight after the motion smoke) timed out on `scanning-prompting`, `overview-windows-minimal` and `findings-windows-minimal`, and a rerun of the expert walk alone reached every visit with 0 violations, exit 0. 0 serious or critical overall. |
| `pnpm exec tsx qa/motion.ts --port 1496` | "every moment measured", exit 0: eleven moments in motion and under reduced motion, the idle plan screen, four logged skips (`motion-breathe`, `motion-reading`, `motion-watch-status`, `motion-fixed-count`). Run alone on an idle machine. |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |

### Read on screen

Folder `apps/desktop/qa/screenshots/iteration4-a/`. Read against DESIGN-PLAYFUL and DESIGN-AGENT 2a: `guided-welcome` (light and dark 1100), `guided-scanning` (light 1100, dark 900), `guided-plan` (light 1100, dark 900), `guided-batch-working` (light 1100, dark 900), `guided-fix-working` (light 900), `guided-fix-done` (light 1100), `guided-end-partial` (light 1100), `guided-end-all-done` (dark 1100), `overview-dev-machine` (light and dark 1100), `watch-window-calm` (light) and `watch-window-act` (dark). Every frozen frame is the whole design: the spiral at its token opacity with the headline, body and "Start" all present on the welcome (the stagger's resting values); the scan dots at their resting size with the counter drawn; the score ring full with the grade word under it at `pace=0`; the done disc at full size with the tick drawn to its end; the cue bar present on the critical "Do this next" card and the horizon at rest on the end screen; the all-done screen with the watch on reading `WATCH_ON.nextTime` and no `allDoneLine` (PLAYFUL 3.12). The working steps match 2a and CHAT-UI's row: the password sentence split into the headline "Your Mac is asking for your password." and the body, two rows "Getting ready · done" and "Fixing 3 things · your password" (the single fix reads "Turning it on · your password"), the kit key on the running row and no spinner, the state word trailing in the meta style, no status line, no list, no primary, no link. The capture script also read the DOM: one `[data-state="running"]` row and no `[aria-live]` inside the rows on every working shot. Nothing needed fixing; no file was changed in this pass.

### Deferred to the other session's files

- `apps/desktop/qa/harness.ts:781-783`: replace the `.guided-status` "Waiting for macOS" wait on `guided-batch-working` with `page.locator(".guided .guided-activity .activity-word").filter({ hasText: "your password" }).waitFor({ timeout: STEP_TIMEOUT })`, update the comment, and add the assertions from DESIGN-AGENT: every `.chat-activity-row` has a visible state word, no `[aria-live]` inside rows, at most one `[data-state="running"]`, `animationName` none on `.guided-tick` and `.spin` under reduced motion. Until then `snap.ts` and `axe.ts` stop at that visit.
- `apps/desktop/src/guided/EndScreen.tsx` (HOLD): `<p><CountUp value={fixed.length} /> {fixed.length === 1 ? "thing" : "things"} fixed today.</p>` in place of `things(fixed.length)`, and `<p>{END.allDoneLine}</p>` between the all-done title and `END.nextTime` only when `allDone && !watchOn`; `EndScreen.test.ts`: textContent match on the line, the order test and the watch-on absence test (PLAYFUL 3.3, 3.12); then enable `motion-fixed-count` in `qa/motion.ts`.
- `apps/desktop/src/guided/copy.ts` (HOLD): `END.allDoneLine: "That's all for today."` with its 1.6 entry in `copy.test.ts`; move `ACTIVITY` from `apps/desktop/src/activity/copy.ts` into `guided/copy.ts` and `ACTIVITY.words` into `CHAT.word` (adding `working: "working"`), delete `activity/copy.ts` and repoint `activity/copy.test.ts`.
- `apps/desktop/src/watch/WatchWindow.tsx` (HOLD): `span.watch-status-inner` keyed by `state.rating` inside the stable `div[role="status"]`; `watch.css`: move `gap` from `.watch-status` to the inner span (the inner rule is already appended); `WatchWindow.test.tsx`: same status node across a rating change; enable `motion-watch-status`.
- `apps/desktop/src/adapters/demo-fix.ts:184-197`: emit per-item progress `{ planId, phase: "running", step: line + 1, of: item.lines.length, item: index }` as `batch.rs` does, with `demo-fix.batch.test.ts` updated; until then the demo's running user-level row shows cumulative numbers.
- Docs not in this build's list: `docs/design/DESIGN-MINERAL.md` section 5 (the eight motion table rows and the spiral exception to "no ambient looping motion"); `docs/design/DESIGN-WARMTH.md` 9b (one sentence pointing at DESIGN-PLAYFUL, the breath runs downward); `docs/design/DESIGN-CHAT-UI.md` line 314 (`working: "working"` in `CHAT.word`); `docs/design/DESIGN-PLAYFUL.md` 3.11 ("passed to `useEased` as its restart token", not a `key`) and 3.1 (the three welcome delays are literal 200/300/400 ms, so the `.guided-welcome-first` selectors sit in the `guided.css` `animation: none` block); `docs/TASKS.md` rows #21 and #23 part A.

### Open

- The failing `useGuided.steps.test.ts` case above, for the session that added it.
- The three expert axe timeouts above did not reproduce on the rerun; they are logged as a one-off, not investigated further.
- `ACTIVITY_STRINGS.sections` is `GUIDED_SECTION_LABELS`, which carries three progress sentences ("Checking your login keys" and two more); nothing feeds `section` rows in part A, and part B should add nouns for `ssh`, `passwordPolicy` and `dotfiles` under the banned-word test.
- `apps/desktop/src/scan/machine.ts` keeps a local `RecheckResult` union structurally identical to core's; a later cleanup can import it.
- Only on a real Mac: the password dialog's timing against the "your password" row on a fast batch, VoiceOver's reading of the always-mounted `p.guided-activity-status` during a batch, the tick's `stroke-dashoffset` under the 0.001 ms rule, WKWebView flipping `prefers-reduced-motion` live.
- The demo server on 1496 (vite pid 86401) was stopped. The scratch scripts stay in `apps/desktop/qa/scratch/it4a/` (git-ignored). No git commands were run.

## Chat home

Date: 17 October 2026. Final check of the chat build (TASKS #12 and #20, `docs/design/DESIGN-CHAT.md` and `docs/design/DESIGN-CHAT-UI.md`, index `docs/archive/DESIGN-ITERATION-4.md`), , on HEAD 950a8cf plus the uncommitted work of build A and the chat. Another session edits the menu bar window in the same checkout, so nothing under `src/watch/`, `src-tauri/src/watch/`, `tray.rs`, `commands.rs`, the two watch adapters or `docs/design/DESIGN-WATCH-WINDOW.md` was touched. Demo mode only for the screens; no fix, no admin command, no git command.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Clean (core, desktop including `qa/tsconfig.json`). |
| `pnpm -r test` | Core 74 files, 735 passed. Desktop 103 files, 1177 passed; 1178 after the scroll fix below (`pnpm exec vitest run` in `apps/desktop`, exit 0). |
| `cargo build` (apps/desktop/src-tauri) | Clean. |
| `cargo test` | Lib 404 passed, 8 ignored. Integration 28 passed across 9 binaries. |
| `cargo clippy --all-targets -- -D warnings` | Clean. |
| `pnpm --filter @talos/desktop build` | Built; the standing advisory about the 619 kB main chunk. |
| `pnpm exec tsx qa/snap.ts --port 1499 --out qa/screenshots/chat` | Exit 0, 904 shots, every walk (expert, guided, ai, accept, watch, chat), no skipped visit. The 41 chat visits were re-captured after the scroll fix with `--only chat` (164 shots, exit 0), so the folder holds the fixed tree. |
| `pnpm exec tsx qa/axe.ts --port 1499` | Exit 0: 28 moderate `page-has-heading-one` on the 14 watch-window states (320 px window, by design, as in the watch round), 0 on every chat, guided, ai, accept and expert screen. The chat walk alone after the fix: 0 violations. |
| `pnpm exec tsx qa/motion.ts --port 1499` | "every moment measured", exit 0: fourteen moments in motion and under reduced motion including `motion-breathe` and `motion-caret` on the chat home, the idle plan screen, one logged skip (`motion-reading`, DESIGN-DAILY not built). |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |
| `target/debug/talos-desktop` for 20 s | Not possible: the binary is single-instance (`tauri_plugin_single_instance`, `tray::on_second_instance`) and another `target/debug/talos-desktop` (pid 74680, started 20:29:28 by another shell, not this session's) was running, so the launch handed off to it and exited 0 at once with nothing on stdout or stderr. No panic from this launch; the running instance was left alone and nothing was killed. |

### Read on screen

Folder `apps/desktop/qa/screenshots/chat/` (git-ignored). Read against CHAT-UI's mock-ups and the maintainer's tests: `chat-opening` (light 1100, dark 900), `chat-opening-since` (dark 1100), `chat-opening-free` (light 900), `chat-batch-card` (dark 1100), `chat-activity-batch` (light 900), `chat-activity-done` (light 1100), `chat-activity-failed` (light 1100), `chat-model-cards` (dark 1100), `chat-model-waiting` (dark 900, light 900), `chat-still-waiting` (light 1100, dark 900), `chat-stopped` (light 900), `chat-limit-notice` (light 900), `chat-watch-act-now` (dark 1100), `chat-lock-card` (light 1100, dark 900), `chat-end` (dark 1100), and the guided end screen `guided-end-partial` (light 1100, dark 900) and `guided-end-all-done` (dark 1100). What matches: the opening parks at the top with the headline, the rust urgent line and the one live card, so the first thing to click is the card's primary; the batch card's three rows, its one primary and "Explain this"; the two activity rows with the kit key and the lower-case state words "done" and "your password"; the result list with ticks and the "Did not change" row with the cross; the model block with the rule, the caret, the badge from the first moment and "Still waiting for ChatGPT." under it; the limit notice under the person's turn with the same sentence in the composer's slot and the three chips still live; the act-now exchange with the red octagon, "See what to do" and "This is fine, I know it"; the lock card with four rows, "Buy the full version, €24 a year", the paste field and "Not now"; the strip's three text links, "Chat" on the walk-through's strip; dark values on every token.

One defect, fixed: at 900x600 the shots of a streaming turn (`chat-model-waiting`, `chat-still-waiting`) left the badge and the still-waiting line below the fold. Two causes, measured with a Playwright probe: `useStickToBottom` followed no content growth while `state.stream.kind !== "idle"`, so the line that lands while the model is still silent was not followed; and a resize of the log while a turn streams was not followed either, which is what the harness does between its 1100 and 900 shots. `apps/desktop/src/chat/scroll.ts`: the ResizeObserver follows a change of the log's own `clientHeight` whatever the stream (one comment: a resize of the log itself is never a partial). `apps/desktop/src/chat/ChatScreen.tsx`: the hook's `streaming` is `state.stream.kind === "streaming"`, so only partials are left unscrolled. `apps/desktop/src/chat/scroll.test.ts`: one case with a stubbed `ResizeObserver` (growth with no resize waits while streaming; a resize follows). After the fix the probe reads distance 0 from the bottom at 900x600 after the send, after the still-waiting line and after a 1100 to 900 resize; both shots show the caret, the badge and the line above the composer. `docs/design/DESIGN-CHAT-UI.md` section 5 carries the note.

Observations, not changed: the lock card at 900x600 and the batch card at 1100 are taller than the log, so their headline sits above the top edge while the primary stays above the fold (the design's bottom-stuck default, kept by the earlier fixer); `chat-end` on a one-step plan reads "I found 1 thing to fix." then `PLAN.urgent` "One of these is urgent.", the same pair the v0.3 plan screen draws (`guided/screens/PlanScreen.tsx:26`), so a singular line is a shared copy change outside this build; the chat's end title after one snooze and no fix was `END.partial` "Your Mac is safer than it was.", the same choice `EndScreen.tsx:171` made (both read `END.nothingToday` "No change today." since the iteration 5 part 2 review); programmatic headline focus draws the focus ring in headless Chrome (`chat-watch-act-now`), as on the guided steps.

### Docs touched in this pass

`docs/design/DESIGN-CHAT.md` "As built" gains one bullet with CHAT-UI's "Docs touched" items (the `region` role, `activity` and `notice`, "New messages", `ICONS.send`, the three strip links, the opening's live card rule, the `src/chat/` files, the guard line, the free composer assertion). `docs/design/DESIGN-AI-PRESENCE.md` section 5 "Blocks": the chat's badge is drawn from the moment the block is appended. `docs/design/DESIGN-CHAT-UI.md` section 5: the scroll note above. `docs/TASKS.md` rows 12 and 20: "built, uncommitted (talos-labs-95); not yet verified by the maintainer". Already in place from the build and checked here: `docs/design/SECURITY-DETAILS.md` Boundary 3 "The chat task" with `names`, the four "Injection defences" sentences and `watch_open_main`'s question rule; `docs/design/DESIGN-AI-PRESENCE.md` sections 1 and 8; `docs/archive/DESIGN-V03.md` sections 1 and 7; `docs/design/DESIGN-AI.md` section 3; `readme.md`'s chat paragraph; `docs/design/DESIGN-AGENT.md` 2a and 4; `docs/design/DESIGN-PLAYFUL.md` 3.8; `apps/desktop/qa/README.md`.

### Deferred to the other session's files

- `packages/core/src/ports/watch-port.ts`: `WatchOpenScreen` gains `"chat" | "connect"`, `openMain(screen, question?)`, the `onOpen` and `onShown` payload gains `question?: string`. `App.tsx`'s `onWatchOpen` is typed structurally as `{ screen: string; question?: string }` and compiles before and after.
- `apps/desktop/src/adapters/tauri-watch.ts`: pass `question` through when it is a string of at most 500 characters. `apps/desktop/src/adapters/demo-watch.ts`: `watch_open=chat&question=` replay (the chat replays it through `withWatchOpenReplay` in `src/app/demo-boot.ts` until then).
- `apps/desktop/src-tauri/src/tray.rs` and `commands.rs`: `OpenScreen::Chat` and `OpenScreen::Connect`, `watch_open_main(screen, question?)` and the `watch:open { screen, question? }` emit; the `chat` case must route to `{ name: "chat" }` (the ask route no longer exists). `apps/desktop/src-tauri/tests/ai_no_logging.rs`: add `src/commands.rs` to `FILES`.
- `apps/desktop/src/watch/WatchWindow.tsx`: the ask field and the "Ask why this matters" link that call `openMain("chat", text)`; the main window matches the draft against core's `askWhyQuestion(headline)`.
- `apps/desktop/src/guided/copy.ts` WATCH block: `WATCH.askWhy` and `WATCH.askPlaceholder`; `copy.test.ts` asserts `WATCH.askWhy` equals the chat's text whenever the key exists.
- `docs/design/DESIGN-WATCH-WINDOW.md`: the ask-field section should say the main window takes the draft through `ChatDraftContext` (`apps/desktop/src/chat/draft.ts`), the event is `draft_received { text, autoSend }` in `apps/desktop/src/chat/state.ts`, and the quoted `CHAT.askWhy` form at line 266 versus the unquoted core text is theirs to resolve.
- `App.tsx` does not pass `next` into `useWatch`, so "Up next" shows only in the demo (the watch session's note). `watch:open { screen: "noticed" }` still goes straight to `fishy.open` (pinned by App tests); the chat appends the act-now exchange whenever `WatchState` becomes `act_now` while mounted, and routing the notification tap through the chat first is an owner call.
- Closed by a9067b8 (the watch session): `WatchOpenScreen` carries `"chat" | "connect"` and `openMain(screen, question?)` in `packages/core/src/ports/watch-port.ts`; `tauri-watch.ts` passes the question with `chat` only, cleaned and cut at 500; `demo-watch.ts` hands it to `onOpen` unrecorded and `demo-boot.ts` replays `watch_open=chat&question=`; `tray.rs` has `OpenScreen::Chat`; `WatchWindow.tsx`'s ask field and "Ask why this matters" send `WATCH_WINDOW.askWhy(headline)`, which is core's `askWhyQuestion`; `src/watch/copy.ts` holds `askPlaceholder`.
- Closed in this pass, 17 October 2026: `App.tsx` passes `next` into `useWatch` (`nextAction(plan, report)` as `{ reportId, ruleId, kind }`, an `unlock` read as `details` since the window only opens home, null without a plan or report; `useGuided` now runs before `useWatch`), pinned by an `App.test.ts` case that lands the launch check-up at pace 0; the earlier four-argument `setProfile` assertions carry the fifth `null`.
- Closed in this pass: the chip (`chat/controller.ts`) and the auto-send match (`chat/useChat.ts`) both read `askWhyQuestion` from core, pinned in `useChat.test.tsx` (the exact text sends once, one character off stays a draft); the unused `CHAT.why` and `CHAT.askWhy` templates left `guided/copy.ts` and `copy.test.ts` no longer looks for a `WATCH.askWhy` string.
- Closed in this pass: `ai/schemas.rs` and `explainer/schemas.ts` cap `ratingReason` at 120 (`explainer-schemas.json` re-emitted, the only fixture that changed; `WATCH_LIMITS.maxReasonChars` was already 120); `qa/motion.ts` `motion-watch-status` measures the crossfade on `watch_flip=act_now&watch_flip_after=1500` (the act span fades in on its first frame, the live region keeps its node); the chat walk's `chat-activity-watch-check` (`check_delay=60000`) and `chat-watch-act-now-mid-chat` (`watch_flip`) ran on port 1501, 164 shots, exit 0, no warning; `motion.ts` "every moment measured".
- Checks on this tree: `pnpm -r typecheck` clean; `pnpm -r test` core 74 files 735 passed, desktop 103 files 1179 passed; `cargo test` 432 passed, 10 ignored; `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` clean. Still open on the watch side: `docs/design/DESIGN-WATCH-WINDOW.md` does not name `ChatDraftContext` or `draft_received`; `tests/ai_no_logging.rs` lists no `src/commands.rs`; `watch:open { screen: "noticed" }` still goes straight to `fishy.open`.

### Only on a real Mac

ChatGPT and Claude streaming (time to first word, the 8 s still-waiting line, a 429 arriving mid-stream, Claude Code's spawn with a watch call in flight); the password dialog's timing against the "your password" row on a fast batch; VoiceOver's reading of the one status element during a batch and a model turn (rows and headlines announced once, the transcript not re-read); the 900x600 fold with the Explain disclosure open on the live card; a `watch:open` draft arriving before the launch check-up lands; the spiral breath's CPU cost on an Intel Mac over a long Claude turn; the single-instance hand-off above, run again with no other instance alive.

The demo server on 1499 (vite pid 73389) was stopped. No git commands were run.

## Seamless chat

Date: 18 October 2026. Final check of the seamless chat pass (TASKS #25 with #20 and #23, `docs/design/DESIGN-CHAT.md` "As built", `docs/design/DESIGN-CHAT-UI.md` sections 2, 4 and 5), , on HEAD a963e86 plus the uncommitted work of this pass and of the other session (threats v2, DESIGN-DAILY and the long-lived Claude Code process). Nothing under `src-tauri/`, the Claude adapter, the watch files, the rules or the fixtures was touched. Demo mode only; no fix, no admin command, no git command, no `claude` binary.

### the maintainer's six points

1. Two identical "Details: Your disk is not locked" rows under one reply. Rows are deduplicated by rule id (`apps/desktop/src/chat/reduce.ts` `rowCovered`, `dropRowsFor`): never twice in one reply, never for a rule an idle, working or failed card already names, never again in the same exchange. `chat-model-cards` and `chat-apple-derived-row` assert it; the shots show one card and no row for its rule.
2. "hi" produced an empty block with "Written by Claude. Not verified." and a disk card. The register is amended: the model may speak as itself, and `packages/core/src/explainer/prose.ts` rejects only action claims and app-identity claims, so a greeting passes (`chat-greeting`: two paragraphs, the badge, no card, no row). A blank or dropped reply never renders as a block: the one line `CHAT.couldNotUse` with "Send again" on the person's turn, no badge, no card, pending intents not run (`chat-dropped-reply`, both schemes). The badge renders only with text (`ChatModel.tsx`). A conversational turn with no intents and no related ids attaches nothing. The exact empty block the maintainer saw on the live Claude build was not reproduced on the UI side; the Claude adapter and `claude_stream.rs` are the other session's.
3. No visible streaming. The UI side holds. The model block appears at `person_sent` with the caret (14 ms after Enter in the probe) and the spiral breathes until the first partial; partials render at the 80 ms floor (`CHAT_PARTIAL_MS`), the caret following the text. `useChat.test.tsx` proves ten partials 100 ms apart render ten distinct lengths and the 80 ms coalescing. Streaming evidence from a Playwright probe on the demo's word-by-word stream (one word per 40 ms, the 238-character disk reply, sampled every 8 ms): at the real pace 27 distinct rendered lengths over 2.16 s with a median gap of 88 ms, the badge on every sample with text; under `pace=0` or reduced motion 8 distinct lengths at a 407 ms median gap, because `pace=0` turns motion off (`app/motion.ts`) and the hook coalesces at `CHAT_REDUCED_PARTIAL_MS` (400 ms). The harness probe on `chat-model-cards` ran under `pace=0` and so measured the reduced cadence; it now runs at the real pace and asks for at least twelve distinct lengths (passes: 229 chat shots, exit 0). What the Claude side still owes: the adapter must forward every `partial` event carrying a `reply` string, and `claude_stream.rs` must emit a partial on every `input_json_delta` that completes a `reply` prefix, not only when the whole object closes; without that the block fills at once however fast the UI is.
4. A reply as one wall of text. `components/ModelText.tsx` splits on blank lines into separate `p` elements of text nodes, no markdown, partials through the same path; the chat instructions ask for paragraphs of at most three sentences with a blank line between. `chat-greeting` and `chat-model-cards` show two paragraphs each and the harness asserts two `p`.
5. The 560 px column about 160 pt left of centre at 1512 pt. The spiral band (`components/Hero.tsx`) clips its own overhang so `.content` never scrolls sideways. `chat-wide` (1512x900, light) asserts the column's left edge equals (1512 minus 560) / 2 = 476 within 2 px on the chat home and on the plan screen, with no chat call; the shot reads centred.
6. A lone "," sent as a turn. The composer sends only text with a letter or a digit (`chat/guard.ts` `hasWords`): Send disabled, Enter ignored, no guard line; the draft path applies the same rule; the machine-text guard stays. `chat-comma` asserts no call.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Core clean. Desktop fails with four errors, all in the other session's in-flight daily work: `src/daily/WeekScreen.tsx` (21, 35 twice) and `src/screens/Overview.tsx` (192), a `"week"` screen id not yet in `app/router.ts` (forbidden here). Zero errors in any file this pass touched; `qa/tsconfig.json` clean. |
| `pnpm -r test` | Core 87 files, 914 passed. Desktop 117 files, 1320 passed, 3 failed, all the other session's daily work: `src/app/demo-boot.test.ts` parseDemoQuery twice (the `dailyDemo` field) and `src/guided/copy.test.ts` "daily copy" under the 1.6 counter ("Checked." scores 2). Every `src/chat` test, the adapter tests and the CHAT block of `guided/copy.test.ts` pass. |
| `cargo test --no-fail-fast` (apps/desktop/src-tauri) | Lib 475 passed, 9 ignored. Integration: 11 binaries pass (32 tests, 2 ignored); `tests/explainer_schemas_contract.rs` fails: the `chat` schema in `ai/schemas.rs` lacks `investigate`, `close_watch`, `remind_rule`, `write_up`, `what_if`, `signalId` and `when`, which `packages/core/fixtures/explainer-schemas.json` has carried since DESIGN-AGENT part B. `src-tauri` is forbidden in this pass; the Rust side's. |
| `cargo clippy --all-targets -- -D warnings` | Clean. |
| `cargo fmt --check` | Clean. |
| `pnpm --filter @talos/desktop build` | Fails at `tsc` on the same four `"week"` errors; `vite build` alone builds (main chunk 648 kB, the standing advisory). |
| `pnpm exec tsx qa/snap.ts --port 1505 --out qa/screenshots/seamless` | The whole walk twice died on the other session's edits: a `page reload src/App.tsx` at 1:45:14 inside `scanning-paced-5s` (a timed visit), then `guided-paywall` at 900x600 (fixed below). Run per walk after that: expert 240 shots exit 0, ai 164 exit 0, watch 190 exit 0, accept 40 exit 0, chat 229 exit 0 (re-shot after the probe change, exit 0). Guided: 116 shots then exit 1 at `guided-end-all-done`, where the harness expects "Your disk is not locked" after the backup step and the licensed plan now shows "Anyone nearby can send you files" (4 of 7), the other session's new rule; outside this pass's harness region, so the expectation is left for that session. |
| `pnpm exec tsx qa/axe.ts --port 1505 --only <walk>` | expert 0 violations, ai 0 (a first run hit the 2:08:19 page reload mid-click and was rerun), watch 30 moderate `page-has-heading-one` on the 320 px window states (by design, as before), accept 0, chat 0 serious or critical and 0 in all. Guided stops at the same stale `guided-end-all-done` step. |
| `pnpm exec tsx qa/motion.ts --port 1505` | "every moment measured", exit 0: 29 moments in motion and under reduced motion, one logged skip (`motion-reading`, DESIGN-DAILY). |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |

### Read on screen

Folder `apps/desktop/qa/screenshots/seamless/` (git-ignored). Read in light and dark: `chat-greeting` (two paragraphs, badge, no card, the three chips), `chat-dropped-reply` (no block, "I couldn't use that answer. Try asking another way.", "Send again", the opening chips, no "Check again"), `chat-wide-light-1512` (centred, the strip's three links, four chips), `chat-model-cards` (two paragraphs, one card, no duplicate row), `chat-activity-batch`, `chat-activity-done`, `chat-activity-failed` (the key row with "your password", the ticks, the cross with "Did not change"), `chat-writeup` (the pre, "Copy it", no path), `chat-remind-tomorrow` and `chat-remind-sunday` (the card collapsed to the clock line, the reply block), `chat-whatif` and `chat-whatif-critical` ("If you leave it:", the score line, "This is the one that would hurt most." on the critical), `chat-do-them-all-list` and `chat-do-them-all-promoted` (the checklist rows with the spinner and dots, "and 3 more", the promoted batch row). Dark values hold on every token.

One defect fixed: the paywall with five locked rules (the fixture gained one with the other session's new rule) put "Not now" 12 px under the 600 px fold at 900x600. `apps/desktop/src/styles/guided.css` (appended): in short windows `.guided-paywall .guided-row` pads 6 px and the list-to-button gap is 12 px; the link now ends at 596 px. Observed, not changed: the write-up's "Still to do" lines are indented by two spaces with no marker inside the `pre` (`buildWriteUp`, core).

### Docs touched in this pass

`docs/design/DESIGN-CHAT.md` "As built": the final-check sentences on the register, the `pace=0` cadence and the paywall rule. `docs/design/SECURITY-DETAILS.md` "Injection defences": the prose check drops only action and identity claims; paths, ports and commands are still dropped by the machine-text rules. `docs/TASKS.md` rows 20 and 23 state cells. `apps/desktop/qa/README.md` `chat-model-cards` cell. `apps/desktop/qa/harness.ts` `chat-model-cards`: `{ paced: true }` and the twelve-length bar.

### What the Claude adapter side still owes

`apps/desktop/src/adapters/claude-plan-explainer.ts` and `src-tauri/src/ai/claude_stream.rs` (the other session): word-by-word partials as in point 3; the first partial `{ reply: "" }` as soon as the output call starts so the still-waiting line is not shown for a model already writing; and `ai/schemas.rs` brought level with the core fixture (the failing contract above). `docs/design/DESIGN-CHAT.md` section 3 (lines 27, 34, 338, 413) still describes the old second-person rule and `containsAppVoice` outside "As built".

### Only on a real Mac

The live Claude build: whether "hi" still yields an empty block once the adapter forwards partials; time to first word on the long-lived process; the 8 s still-waiting line against a slow first token; the on-device 3B model's window with the longer `ON_DEVICE_CHAT_SENTENCE`; VoiceOver's reading of a streamed paragraph; the spiral breath's CPU on an Intel Mac over a long turn.

The demo server on 1505 (vite pid 84072) was stopped. No git commands were run.

## First paint

Date: 18 October 2026. Final check of the first-paint pass (TASKS #20 and #25, `docs/design/DESIGN-CHAT-UI.md` "As built" paragraph "First-paint pass", `docs/design/DESIGN-CHAT.md` "As built" bullet), on HEAD cebf836 plus the uncommitted work of this pass and of the other session (daily reading). the maintainer's report: "the chat interface is very weird and not working, you can see it keeps being blank and you don't see message sent for the first 10 seconds."

### The five invariants

1. The person's bubble renders on send before any call: `useChat.test.tsx` (kinds end `["person", "model"]` with no timers run and no `chat` call); `chat-model-waiting` reads `.chat-person` in one `page.evaluate` right after Enter with no `waitFor`.
2. Within one frame a model block with the caret, a visible "Writing" line and Stop, and the spiral breathes: `ChatModel.tsx` draws `p.chat-meta.chat-writing` while a block streams with no text; `chat-model-waiting` reads the caret, the line, Stop, `data-writing="true"` and `animationName` `spiral-breathe` in the same evaluate; `qa/webkit.ts` repeats it in Playwright's WebKit.
3. The opening is first after Check again (`chat-check-again-opening`, the `.chat` element replaced), on a relaunch (`chat-continue-opening`) and across a Details or a Step by step round trip, where the person turn survives with "Stopped." and "Send again" (`chat-details-round-trip`, `chat-step-by-step-round-trip`; `chat/store.ts` keyed by `plan.reportId`).
4. Partial text replaces the caret: `chat-model-cards` at the real pace, unchanged.
5. The still-waiting line at 8 s: `chat-still-waiting-paced` at the real pace (absent at 7 s with the Writing line present, present at 8.5 s with the Writing line gone, both gone at the first partial); a failed or empty reply is the authored line (`chat-dropped-reply`, unchanged).

### The six defects and the layer change

- D1, the stale bridge: `useChat.ts` hands the controller a Proxy over `live.current.bridge`, so `fixed`, `doneStepIds`, the plan and `permission` are read at call time; the test fake rebuilds its bridge object so a stale read would fail.
- D2, the transcript lost on every route away: `chat/store.ts` holds the `ChatState` on `ChatBridge.transcript`, keyed by `plan.reportId`, written on every state change and read as the reducer's initial state on remount. A turn in flight at unmount ends with `left_mid_turn` ("Stopped when you left.", "Send again"); the controller seeds its turn counter from the restored transcript; a transcript written under another provider is not restored; `rebuilt()` and `finalPlan` keep the `reportId` across a recheck.
- D3, `opened` leaving the composer busy with the request alive: the reducer readies the composer and `useChat` aborts before dispatching it.
- D4, `send` returning true with nothing sent: it returns false with no report or plan, so the draft stays in the field.
- D5, no visible Writing line: `ChatModel.tsx` draws `p.chat-meta.chat-writing` "Writing" while a block streams with no text and no still-waiting line; the status element keeps its announcement.
- D6, the dead `cleared` action: deleted from `ChatAction` and the reducer. "Check again" is `rescan`, which unmounts the screen; `opened` follows on remount with the new `reportId`.
- The layer change: `.hero-spiral svg { will-change: opacity }` (`base.css`, next to the breath keyframe) and `.chat-inner { will-change: transform }` (`chat.css`), so the send that flips `data-writing` and grows the log adds no compositing layer in WebKit. Reduced motion is unchanged. It is a mitigation for a hypothesis, not a reproduced defect (see "Left open").

### Checks on the final tree

Re-run on the whole walk at the final check (2026-10-18, after the review fixes).

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Core and desktop clean (src and `qa/tsconfig.json`). |
| `pnpm -r test` | Core 87 files, 917 passed. Desktop 120 files, 1371 passed, 0 failed. |
| `cargo test --no-fail-fast` (apps/desktop/src-tauri) | Lib 479 passed, 9 ignored; every integration binary passes, `explainer_schemas_contract` included. |
| `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` | Clean. |
| `pnpm --filter @talos/desktop build` | Clean (main chunk 652 kB, the standing advisory). |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-1510`, `vite preview --port 1510` | The static bundle; no source edit in this check. |
| `pnpm exec tsx qa/snap.ts --port 1510 --out qa/screenshots/first-paint` | The whole walk: exit 0, 1083 shots, no layout warning. |
| `pnpm exec tsx qa/axe.ts --port 1510` | Exit 0: 30 moderate `page-has-heading-one` on the 320 px watch states (by design), 0 serious or critical. |
| `pnpm exec tsx qa/motion.ts --port 1510` | "every moment measured", exit 0; one logged skip, `motion-reading`, whose "not built" message is stale now that 940f292 landed (`qa/motion.ts` is the other session's). |
| `pnpm exec tsx qa/webkit.ts --port 1510 --out qa/screenshots/first-paint-webkit` | Exit 0: `chat-opening-webkit`, `chat-model-waiting-webkit`. |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |

The earlier chat-only and guided-only runs on 1509 (249 and 200 shots) stand as recorded below; the table above is the re-run on the whole walk.

| Earlier run | Result |
|---|---|
| `pnpm -r test` (before the review fixes) | Core 87 files, 917 passed. Desktop 120 files, 1359 passed. |
| `cargo fmt --check`, `cargo test --test explainer_schemas_contract` | Clean; `rust_schemas_match_the_core_fixture` passes (`ai/schemas.rs` carries the five part B intents, `signalId` and `when`). |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1509` | The static bundle, rebuilt after the last source edit. |
| `pnpm exec tsx qa/snap.ts --port 1509 --out qa/screenshots/first-paint --only chat` | Exit 0, 249 shots, no layout warning. |
| `pnpm exec tsx qa/axe.ts --port 1509 --only chat` | 0 violations. |
| `pnpm exec tsx qa/webkit.ts --port 1509 --out qa/screenshots/first-paint-webkit` | Exit 0: `chat-opening-webkit` and `chat-model-waiting-webkit`. |
| `pnpm exec tsx qa/snap.ts --port 1509 --out qa/screenshots/first-paint-guided --only guided` | Exit 0, 200 shots, through `guided-end-all-done` (the AirDrop step between the backup and the disk) and the daily walk. |

### Read on screen

`chat-model-waiting` (Chrome, light 1100) and `chat-model-waiting-webkit`: the bubble, the caret, "Writing" under it, the Stop square, the opening first. `chat-still-waiting` (dark 900): "Still waiting for ChatGPT." in place of the Writing line. `chat-still-waiting-paced`: captured after the first word, "Your disk" with the badge and no meta line. `chat-details-round-trip` (light) and `chat-step-by-step-round-trip` (dark): the opening, the one person turn, "Stopped.", "Send again", the opening chips, no block, Send in the slot. `chat-check-again-opening`: "Nothing needs fixing." first, two chips, no person turn. `chat-continue-opening` (dark 900): the opening, the disk row, the firewall card inside the first exchange. `chat-activity-batch`: "Getting ready done" and "Fixing 3 things your password" with the key icon.

One harness fix: `chat-activity-batch` waited for any running row and read its word, and the "Getting ready" row runs for a moment before the admin row, so the read raced ("working"); it now waits for `[data-activity="fixing"]`. Not a product change.

### Left open

Every detour unmounts `ChatScreen`, so a turn in flight is stopped at the detour rather than continued (the brief asked for Details to continue it; it needs the controller hoisted out of `useChat`, deferred as the plan said). Activity rows under a card are not in the store and do not survive a detour. `useChat.test.tsx` holds two first-paint describes with one overlapping case (the unmount-to-stopped-turn); both pass. The strip reads the old links for one frame on every phase change (pre-existing). The live Claude build is unverified by the maintainer.

Review fixes (2026-10-18): the detour stop now reads "Stopped when you left." rather than "Stopped." (the round-trip shots assert the new line); continuing a turn across Details stays deferred. The compositing cause of the maintainer's blank transcript is a hypothesis: Playwright WebKit drew the first frame correctly before and after the `will-change` layers, so the shots cannot tell fixed from unaffected. One run of the real Tauri app is needed: type a question and watch the first second for the bubble, the caret and the Writing line. If the blank persists, the next leads are the Claude adapter's `claude_chat_turn` path (a turn hangs while the Rust command is missing) and HMR mid-edit; text antialiasing is not a lead, since `base.css` sets `-webkit-font-smoothing: antialiased` globally.

### WebKit evidence

`qa/screenshots/first-paint-webkit/chat-model-waiting-webkit-light-1100.png` (Playwright WebKit, light, 1100x760, one plain screenshot after the one-evaluate read): the opening at the top, the disk card, "5 more in the full version.", the person's bubble "Why does the disk matter?", the model block's rule with "Writing" under the caret, the Stop square beside the field. `chat-opening-webkit-light-1100.png`: the same opening with the four chips and the Send arrow, no block. The same two states in Chrome (`first-paint/chat-model-waiting-light-1100.png`, `-dark-900.png`) read identically apart from the scheme. What WebKit cannot show: the engine drew the first frame correctly before the `will-change` layers too, so the shots prove the DOM and the paint in Playwright's WebKit, not the fix in WKWebView.

### What only the Tauri window can confirm

the maintainer's blank transcript was not reproduced in Chrome or in Playwright's WebKit. Please run the app, open the chat on Claude, type a question and press Enter, and report the first second in order: does the bubble appear at once, does the block with the caret and the "Writing" line appear under it, and does the first word replace the caret (or the "Still waiting for Claude." line arrive at 8 s)? If the transcript is blank for those ten seconds, the next leads are the Claude adapter's `claude_chat_turn` path and HMR mid-edit, both outside this pass.

The demo servers on 1510 and on 1509 (left from the earlier run, which this section had recorded as stopped) were stopped at the end of this check. No git commands were run.

## Chat follow-up: warm-up hooks and the daily line

Date: 18 October 2026. Three small items in the chat on HEAD 940f292 plus the uncommitted tree, demo mode only. Nothing under `src-tauri/`, the watch files, `app/demo-boot.ts` or the Claude adapter was touched; no git command, no `claude` binary.

- The resident Claude process. `apps/desktop/src/chat/useChat.ts` calls the port's `warm?.()` once per mount (a ref survives StrictMode's double effect) and once more when the provider changes while mounted; `reset?.()` when a later `reportId` opens on the same mount, and `chat/controller.ts` calls it on every Check again (`rescan`), so the fresh process starts during the scan; `off?.()` when availability reads `off` while mounted. The switch and Disconnect live on Settings while the chat is unmounted, so `App.tsx` calls the exported `chatProcessOff` where it already leaves the chat: the `settings.explainer` effect (the switch going off, or another provider chosen, on the old provider's settings) and `onDisconnect`. The port is built with `aiEnabled: true` so the provider's adapter answers rather than the no-explainer. Every call is fire-and-forget with the rejection swallowed; the demo and test ports without the methods are left alone. `useChat.test.tsx` "the resident chat process and the daily line": one warm at mount, one more on `claude_plan`, one reset per new `reportId` and per Check again, one off on `off`, one warm under StrictMode, a plain port untouched.
- The daily line. `useChat` reads `useDaily().reading`; `opened` carries it (`state.ts` `reading: DailyReading | null`) and a new `reading_changed` event lands it on the opening once the history loads (`reduce.ts`; an equal kind, word and clause returns the same state, so a restored transcript stays restored). `ChatApp.tsx` draws it first, above the Since rows and the headline, through `DailyLine` and `drawsDailyLine` exported from `daily/DailyCard.tsx`; the plan screen uses the same two, so both skip an act-now day, a day with rows but no word, and anything before the first row. No "Today:" label, as on the plan screen; `DAILY.label` stays unused. Tests: `state.test.ts` (opened with and without a reading, `reading_changed`), `ChatApp.test.tsx` (new), the hook test above. The demo's default calm seed puts "Calm. Day 30 of nothing changed." first on `chat-opening` (`qa/screenshots/first-paint/chat-opening-light-1100.png`).
- `qa/motion.ts`: `motion-reading` measures the line's arrival on the plan screen (`.daily-word` fade-in over 0.2 s, `.daily-clause` 0.1 s behind, both at opacity 1 after, no control, frozen under reduced motion) and the bars on the Overview's card (`rect.daily-bar` runs `bar-grow` over 0.6 s from a scaleY under 1 to rest, `none` under reduced motion, seven bars). Both are polled from the page load or the click: a locator wait re-checks at 100 to 250 ms and missed the fade on the first run. No skip is left.

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Core clean. Desktop fails only in the other session's watch-port work (`WatchPort` gained `onActivity`, `investigate` and `closeWatch`: `adapters/demo-watch.ts`, `adapters/tauri-watch.ts`, `adapters/index.ts`, `adapters/demo.ts`, `app/testing.ts`, `guided/fishy/useFishy.test.ts`). Zero errors in any file this pass touched; `qa/tsconfig.json` clean. |
| `pnpm -r test` | Core 88 files, 925 passed. Desktop 121 files, 1401 passed, 0 failed. |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1511` | The static bundle, rebuilt after the last source edit. |
| `pnpm exec tsx qa/motion.ts --port 1511` | "every moment measured", exit 0: 15 moments in motion and under reduced motion plus the idle screen, no skip. |
| `pnpm exec tsx qa/snap.ts --port 1511 --out qa/screenshots/first-paint --only chat` | Exit 0, 249 shots. |

Not done: the "Your week" chip in the fourth opening slot (DESIGN-DAILY section 3, DESIGN-AGENT 2j), and the "designed, not built" headings in `docs/design/DESIGN-DAILY.md` section 3 and `docs/design/DESIGN-CHAT-UI.md` section 2 still read so. Only on a real Mac: `claude_chat_warm` at mount on the live build, and whether a turn after Check again answers on the fresh process.

The demo server on 1511 (vite pid 27705) was stopped. No git commands were run.

## Agent part B, chat side

Date: 18 October 2026. The final check of the chat side of docs/design/DESIGN-AGENT.md part B on HEAD 98982bf plus the uncommitted tree, after the review fixes (DESIGN-AGENT section 12). Demo mode only, a static build on port 1514; no git command, no `pnpm tauri dev`, no `claude` binary, nothing run as admin. The seven items of the brief, as built:

1. `WATCH_AGENT_PORTS_READY` is true (`packages/core/src/chat/allowed.ts`). `buildAllowed` lists `investigate` with the live `watch.items[].signalId` while the watch is active, and `close_watch` while it is active and `watchEveryMinutes` is not 15; the grammars route "look into this" and "watch closer for an hour" to the real intents.
2. `apps/desktop/src/activity/useActivity.ts` (`useWatchActivity`) subscribes to `port.onActivity` once per port and turns each payload into one `probe` row (`cardId` the round id, `id` round plus probe, `reason` as `modelLine`, the outcome word); a payload for a round the chat no longer shows is dropped.
3. "Look into this": the chip and the typed form call `port.investigate(signalId)` once (`controller.ts` `investigateSignal`, guarded by `roundPending`); the round message carries `ACTIVITY.investigate.lead`, the rows through `rowsFor`, the grey reason line with the provider badge, and the re-rated state line; `round_started`, `round_rated` and `round_refused` in `reduce.ts`; the refusals for `watch_off` (with "Open Settings"), `full_version`, `full_version_recheck`, `cap_reached` and `limit_reached` (inside the round, above its state line), `busy`, `no_provider` and `could_not_start`; a second tap while the round is on screen or its ack is out scrolls to the round and calls nothing.
4. "Watch closer for an hour": the chip in 2e's states, `port.closeWatch(60)` once, the until line through `formatTime`, `closer.paused` on a paused watch, `closer.already` ("I check every 15 minutes as it is.") with the chip suppressed at 15 minutes.
5. The write-up card's "Save as a file…" calls `writeup_save` with the card's own text through `apps/desktop/src/adapters/writeup.ts` (`TauriWriteUp`, `DemoWriteUp` scripted by `writeup_save=saved|cancelled` and recorded as a length only); "Saved." on `saved`, nothing on `cancelled`, `writeUp.failed` on an error; a second tap while the panel is up calls nothing (`savesPending`).
6. The chip row follows 2j (`apps/desktop/src/chat/chips.ts`): Look into this and Watch closer for an hour after a watch look or act message, neither after the closer message, at most four chips in every state.
7. Tests and shots: `useChat.test.tsx` "the investigation round, the closer watch and the save link" (14 cases), `useActivity.test.ts`, `adapters/writeup.test.ts`, `state.test.ts`, `chips.test.ts`, `copy.test.ts`, core's `allowed.test.ts` and `validate.test.ts`; the harness rows `chat-investigate`, `-done`, `-apple`, `-off`, `-cap`, `-limit`, `-noprovider`, `-watch-off`, `-free`, `-act`, `chat-check-again-free`, `chat-closer-watch`, `-paused`, `-already`, `chat-writeup-saved` and `-cancelled`.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Core and desktop clean, `qa/tsconfig.json` included. |
| `pnpm -r test` | Core 88 files, 925 passed. Desktop 122 files, 1435 passed, 0 failed. |
| `cargo test` in `apps/desktop/src-tauri` | 539 passed, 0 failed, 11 ignored across the lib (505), the twelve integration suites and the doc tests. `tests/explainer_schemas_contract.rs` passes: `ai/schemas.rs` now carries the sixteen kinds, `signalId` and `when` (an uncommitted change by the other session; nothing under `src-tauri/` was touched in this check). |
| `cargo clippy --all-targets -- -D warnings` | Clean. |
| `cargo fmt --check` | Clean. |
| `pnpm --filter @talos/desktop build` | Passes (the standing chunk-size advisory). |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1514 --strictPort` | The static bundle; no source edit followed it. |
| `pnpm exec tsx qa/snap.ts --port 1514 --out qa/screenshots/agent-b-wire` | The whole walk: exit 0, 1139 shots, no `[qa]` warning. |
| `pnpm exec tsx qa/axe.ts --port 1514` | Exit 0: 30 moderate `page-has-heading-one` on the 15 watch-window states in both schemes (the 320 px window, by design, as in every earlier round); 0 on every chat, guided, ai, accept, daily and expert screen; 0 serious or critical. |
| `pnpm exec tsx qa/motion.ts --port 1514` | "every moment measured", exit 0: 15 moments in motion and under reduced motion plus the idle plan screen, no skip. |
| `pnpm exec tsx qa/webkit.ts --port 1514` | Exit 0, the two WebKit chat shots in `qa/screenshots/webkit`. |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |

### Read on screen

`apps/desktop/qa/screenshots/agent-b-wire/`. Read in both schemes across 1100 and 900: `chat-investigate` (the lead, one row reading "working", no state line yet, the chips unchanged), `chat-investigate-done` (three rows reading "changed", the ChatGPT badge under the first, "Still one thing to look at.", the closer chip after it and no second look chip), `chat-investigate-apple` (the Apple Intelligence badge, no "Decided by the app itself"), `chat-investigate-off` and `-noprovider` (rows reading "same", no grey line, no notice), `chat-investigate-cap` and `-limit` (the refusal inside the round between the rows and "This needs doing now.", then the act card), `chat-investigate-watch-off` (the refusal with its one "Open Settings" link), `chat-investigate-free` and `chat-check-again-free` (the full-version lines with no way out), `chat-investigate-act` (the act card appended live after the round, one primary), `chat-closer-watch` ("I'll check every 15 minutes until HH:MM." as one ok row, "What's next? · Show me the list" after it), `chat-closer-paused`, `chat-closer-already` (no closer chip, the look chip kept), `chat-writeup-saved` ("Saved." on the link's baseline at both widths) and `chat-writeup-cancelled` (the link alone). Nothing needed a fix; no source file changed in this check.

### Docs touched in this pass

docs/design/DESIGN-AGENT.md section 12 (a final-check paragraph appended), docs/TASKS.md row 23 (the state cell only), this section. docs/design/SECURITY-DETAILS.md is unchanged: the chat-side paragraph already describes the three calls, and nothing new is persisted or sent (the transcript store is one in-memory entry; `closeWatchUntil` is in Rust's `watch-settings.json`, already in the table).

### Left open

- `watch-window-closer-hour` (320 px, `watch=calm&closeWatch=60`) is the watch walk's and is not in the harness yet.
- A look-rated round appends no watch card (`cardHeadline` would read "Act now:"); the state line stands alone until the maintainer chooses a look headline.
- The demo's apple provider emits the judge's reason, so `chat-investigate-apple` asserts the badge, not "no grey line".
- The activity rows of a round live in `useChat`'s `extras`, not in the transcript store; a detour drops them and the state line survives.

### Only on a real Mac

A full investigation round on a licensed signed build (the socket-table probes are unreadable on `pnpm desktop`); the `rfd` save panel under `Accessory` activation when the main window was opened from the tray; the one-hour closer watch across a sleep; the time from tap to first row on a cold sweep.

The preview server on 1514 (vite pid 19109) was stopped. No git commands were run.

## Checkup task and the daily paragraph

Date: 18 October 2026. The final check of docs/design/DESIGN-AI-PRESENCE.md moments 1 to 4 and docs/design/DESIGN-DAILY.md section 4 on HEAD 69993b3 plus the uncommitted tree, after the review fixes (DESIGN-AI-PRESENCE section 11). Demo mode only, a static build on port 1516; no git command, no `pnpm tauri dev`, no `claude` binary, nothing run as admin. No source file changed in this check.

### The four readings

1. The plan reading: one `checkup` call with `moment: "plan"`, the derived context, the step rule ids and the previous diff. It is the model block under "Show me the list" on the plan screen (`.guided-plan-brief`, below the list when the list is open) and the block under the chat's opening message (`brief_ready`, `turnId: "brief"`). The demo answers it only with `brief=canned`.
2. The step lines: `stepLines[]` come back with the plan reading and are cached in the plan slot, one per step. Each sits under the step's link and above "Explain this" on the fix, show and batch frames (`.guided-step-line`) and under a card's link in the chat (`.chat-step-line`), never between the sentence and the primary.
3. The end reading: `moment: "end"` with the fixed rule ids and the next rule id, asked after the last fix and refreshed once. It sits under the next card and above the group rows on the end screen (`.guided-summary .guided-end-brief`) and under the end message in the chat, keyed on the slot so a refreshed end lands under the last end message.
4. The daily paragraph: `moment: "daily"` with `day: DayInput` (numbers, one enum, rule ids), validated by the numbers check (no digit, weekday or number word before minutes, hours, days, weeks or changes) and the reassurance list on top of the prose checks. It renders on "Your week" and the Overview daily card only (`div.daily-model > div.guided-model.daily-brief`), never in the chat.

### The call budget as built

At most four app-started calls per landed plan: the plan reading at `landed()` when AI is available (one probe when the availability is still null, shared by concurrent briefs), the daily call queued behind it from `useDailyBrief` once today's `daily.json` row exists, on a non-empty day, once per local day, and the end reading after the last fix plus one refresh. `BriefState.calls` is the landed plan's: `brief_cleared` (the AI switch off, a provider change, Disconnect) empties the slots and keeps the count, and only a new landing resets it. A person's request that starts first wins; a brief never retries and never answers `busy`; an end or daily call asked while another brief writes waits for it and re-checks the refusals before starting. `last-brief.json` holds the plan slot and the daily slot, re-validated on load and cleared on Disconnect, a provider change, the switch off and the Developer Reset; its Rust command trio is still deferred, so the Tauri build keeps nothing yet (below).

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Core and desktop clean, `qa/tsconfig.json` included. |
| `pnpm -r test` | Core 89 files, 957 passed. Desktop 131 files, 1519 passed, 0 failed. |
| `cargo test` in `apps/desktop/src-tauri` | 506 lib tests plus 34 across the integration suites and doc tests, 0 failed, 11 ignored. `tests/explainer_schemas_contract.rs` pins the wire name `checkup`. |
| `cargo clippy --all-targets -- -D warnings` | Clean. |
| `cargo fmt --check` | Clean. |
| `pnpm --filter @talos/desktop build` | Passes (the standing chunk-size advisory). |
| `pnpm sidecar:build` | Writes `aarch64-apple-darwin`, `x86_64-apple-darwin` and `universal`. The binaries are gitignored; the on-device path cannot be exercised on this Mac. |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1516 --strictPort` | The static bundle; no source edit followed it. |
| `pnpm exec tsx qa/snap.ts --port 1516 --out qa/screenshots/checkup` | The whole walk: exit 0, 1193 shots, no `[qa]` warning. |
| `pnpm exec tsx qa/axe.ts --port 1516` | Exit 0: 32 moderate `page-has-heading-one` on the 16 watch-window states in both schemes (the 320 px window, by design; `watch-window-closer-hour` is the state added since the last pass); 0 on every chat, guided, ai, accept, daily and expert screen; 0 serious or critical. |
| `pnpm exec tsx qa/motion.ts --port 1516` | "every moment measured", exit 0: every moment in motion and under reduced motion plus the idle plan screen, `motion-reading` among them, no skip. |
| `pnpm exec tsx qa/webkit.ts --port 1516` | Exit 0, the two WebKit chat shots in `qa/screenshots/webkit`. |
| `pnpm exec tsx scripts/contrast.ts` | "all pairs pass". |

### Read on screen

`apps/desktop/qa/screenshots/checkup/` (gitignored). The thirteen reading shots were read in both schemes at 1100, and `daily-week-fix-reading`, `chat-opening-brief` and `daily-overview-reading` at 900 as well: `guided-plan-brief` and `-apple` (the block under "Show me the list" with the ChatGPT and the "Written on this Mac by Apple Intelligence" badge, the quoted headlines in the text), `guided-plan-brief-none` and `guided-end-brief-none` (no block), `guided-fix-step-line`, `-show-` and `-batch-` (the line under "Do this later" or "Do these later", above "Explain this"), `guided-end-brief` (under the "Do this next" card, above "Still waiting"), `chat-opening-brief` (the reading under the opening's sentence, the card's own line inside the card under "I'll do it later"), `chat-card-step-line`, `chat-end-brief` (the end reading under "I'll check again next time you open me."), `daily-week-fix-reading` (under the month bars, beside "Still open: The firewall is off.") and `daily-overview-reading` (under the week bars, above the "Your week" link). Every badge reads "Not verified." Nothing needed a fix.

### Docs touched in this pass

docs/design/DESIGN-AI-PRESENCE.md section 11 (a final-check paragraph), docs/design/DESIGN-DAILY.md "Section 4 as built" (a final-check paragraph), docs/design/SECURITY-DETAILS.md Boundary 3 "The checkup task" and the "Last readings" row of Data at rest (one sentence each), docs/TASKS.md rows 10 and 24 (the state cells only), this section.

### Left open

- The Rust commands `brief_load`, `brief_save` and `brief_clear`: until they land the Tauri build re-asks the plan brief once per launch and skips the daily call (`FileBriefStore.persists` false).
- `engine.rs` does not exempt `Task::Checkup` from the 25 s first-partial timeout, so a slow on-device reading is reported as `internal`; the `mod.rs` task-name assertion and the Swift field-name parity test are not written.
- Moments 5 to 8 of DESIGN-AI-PRESENCE and the watch window line; `markFixed` is not wired to `recordDailyFix`.
- `App.test.ts` has no case for the Reset, Disconnect and switch-off clears wired in `App.tsx`.

### Only on a real Mac

The real plan reading on ChatGPT and on Claude Code (the demo's text is canned); the daily paragraph's drop rate under the numbers rule, which a live model may fail often enough to leave the card bare; the on-device checkup once Apple Intelligence reports the model ready (this Mac answers `model_not_ready`); the busy rule on Claude Code, where a person's request must stop a running brief on the one long-lived session.

The preview server on 1516 (vite pid 80292) was stopped. No git commands were run.

## State of the tree, 422795e

Date: 18 October 2026. The whole-product regression walk on the maintainer's editor commit 422795e (the agent-B chat side, the checkup task and the daily paragraph, the brief store's three commands), run by the watch-side session from a static demo build (`VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1431`). The only file that changed after the bundle was built was `src/styles/CONTRAST.md`, regenerated with no diff, so every row below is of 422795e.

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Clean, core and desktop (app and qa). |
| `pnpm -r test` | Core 89 files, 957 passed. Desktop 131 files, 1519 passed, 0 failed. |
| `cargo fmt -- --check`, `cargo clippy --all-targets`, `cargo test` (src-tauri) | fmt clean after two reflows of the brief-store pass, clippy 0 warnings, 509 lib tests plus the integration suites, 0 failed, 11 ignored (the live-Mac ones). |
| `pnpm exec tsx qa/snap.ts --port 1431 --out qa/screenshots/state` | 1193 shots, exit 0, no warning line (no clipped window, no stray primary). |
| `pnpm exec tsx qa/snap.ts --port 1431 --only daily` | 60 shots, exit 0. |
| `pnpm exec tsx qa/axe.ts --port 1431` | Exit 0: 32 moderate `page-has-heading-one` on the 16 watch-window states in both schemes (the 320 px window, by design, as in every earlier round); 0 serious or critical. |
| `pnpm exec tsx qa/webkit.ts --port 1431` | Exit 0: the chat opening and the first frame after Enter in WebKit. |
| `pnpm exec tsx qa/motion.ts --port 1431` | Exit 0, "every moment measured": every moment in motion and under reduced motion, `motion-reading` included, plus the idle screen. |
| `pnpm exec tsx scripts/contrast.ts` | All pairs pass; `CONTRAST.md` unchanged. |

Nothing the walks show is unowned. `qa/screenshots/state` was emptied at 10:33 by something outside both sessions (git-ignored, no commit touches it); the walk was re-shot into `qa/screenshots/state-422795e` for reference. The visual pass over the shots is folded into the next iteration's QA, which the maintainer opened on 18 October with a new brief (code blocks for commands, agent-run fixes as recipes, the Full Disk Access listing, shorter copy, a responsive wide layout, the model badge replaced by a disclaimer at connect time, a sidebar with back buttons): `docs/archive/DESIGN-ITERATION-5.md` when written.

The preview on 1431 is stopped at the end of this check. No git command other than the commit of this section was run.

## Wide windows, iteration 5 layout lane

Date: 18 October 2026. the maintainer's screenshot showed the end screen at full width with the column sitting left. Reproduced on a static demo build (`VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1521`) with a read-only Playwright probe (`qa/scratch/wide-95-layout/probe.ts`, git-ignored, 36 PNGs under `before/` and `after/`) that measures `main.guided`, `.content` scroll against client width, `.chat-foot`, `.chat-composer`, `.screen`, `.expert-grid`, `.findings-layout`, `.detail > .card` and `.settings` at 1512x900, 1800x1000 and 2200x1200 on twelve screens.

### Before, HEAD d61ffad

| Screen | 1512 | 1800 | 2200 | Cause |
|---|---|---|---|---|
| Welcome, plan, step, end partial, end all done, chat opening, week, What I watch | `main.guided` 476+560, offset from centre 0, `.content` 1512/1512 | 620+560, 0, 1800/1800 | 820+560, 0, 2200/2200 | None in HEAD. `guided.css` centres the column (`width: min(var(--guided-width), 100%); margin: 0 auto`); the spiral band is a 400 px clip at the right edge (1112, 1400, 1800) and the horizon band spans the viewport; `.chat-foot` and `.chat-composer` share the column's box. the maintainer's shot is the pre-seamless state the earlier section recorded as fixed; only `chat-wide` pinned it. |
| Overview | `.expert-grid` 250+820 in a `.screen` of 220+1292 | 250+820 in 1580 | 250+820 in 1980 | `screens.css` `.expert-grid { max-width: 820px }`; `components.css` `.expert-head { max-width: 870px }` put Rescan at x 1090 at every width. |
| Findings | `.findings-layout` 250+1232 (with the aside) | 250+1520 | 250+1920 | Filled already with the aside; without it `.findings-layout { max-width: 820px }` pinned it left. The head's 870 cap left Rescan 400 px short of the list's right edge. |
| Finding (the firewall) | `.detail > .card` 250+700 | 250+700 | 250+700 | The 700 px measure under a left-anchored toolbar; `accept.css` `.accept-strip` 700 as well. |
| Settings | `.settings` 220+1292 | 220+1580 | 220+1980 | None: the 740 cap loses to `.shell-expert .screen { max-width: none }`. |

No screen scrolled sideways (`document.scrollWidth` equal to the width, `.content.scrollWidth` equal to its `clientWidth` on all 36 measurements).

### Fix, CSS only

`src/styles/screens.css`, a wide region appended after the 960 px media block: `.expert-grid, .findings-layout { max-width: none }`, `.detail { --expert-measure: 820px }`, `.detail > .card, .detail > .ai-card-host { max-width: var(--expert-measure) }`. `src/styles/components.css`: the `max-width: 870px` line removed from `.expert-head`. `src/styles/accept.css`: `.accept-strip { max-width: var(--expert-measure, 700px) }`, the strip being a sibling of the cards inside `.detail`. The grid's `minmax(200px, 1fr)` column is unchanged: a later `grid-template-columns` in the appended region would override the 960 px media rule, and 200 px is never the binding constraint at these widths. No markup moved; `Overview.tsx`, `Findings.tsx` and `Settings.tsx` keep their wrappers. `scripts/contrast.ts` unchanged, all pairs pass.

### After

| Screen | 1512 | 1800 | 2200 |
|---|---|---|---|
| Overview `.expert-grid` | 250+1232 | 250+1520 | 250+1920 |
| Findings `.findings-layout` | 250+1232 | 250+1520 | 250+1920 |
| Finding `.detail > .card` | 250+820 | 250+820 | 250+820 |
| Finding `.detail > .card` (review fix, 18 October, `.screen.detail` centred right of the sidebar) | 456+820 | 600+820 | 800+820 (2200) |
| Settings `.settings` | 220+1292 | 220+1580 | 220+1980 |
| Settings `.settings-section` (review fix, 18 October, the 820 px measure) | 250+820 | 250+820 | 250+820 |
| `.toolbar.expert-head` (every expert screen) | 220+1292 | 220+1580 | 220+1980 |
| Guided and chat screens | unchanged, offset 0 | unchanged | unchanged |

Baselines that move: every finding-detail and accept-strip shot at 1100x760 widens from 700 to 820 px (the screen's inner width at 1100 is exactly 820); the Overview and Findings at 900 and 1100 do not move (636 and 820 px before and after).

### Harness

`qa/harness.ts` gains a module-level `assertWide(page, width, kind)` with `assertWideExpert` (the region before the chat constants) and five visits at 1512x900 light with their own `Shot.size`: `expert-wide` in `walk` (Findings, the firewall finding, Settings, the Overview, the Overview again at 1800x1000), `guided-wide` in `walkGuided` (welcome, plan, the firewall step, the all-done end and the partial end, both ends again at 1800x1000), `coverage-wide` in `walkWatch`, `chat-wide` in `walkChat` (switched from its own closure to the shared function, which also checks the foot and the composer against the column), `daily-wide` in `walkDaily`. The rules are in `qa/README.md`, "Wide windows". `tsc --noEmit -p qa/tsconfig.json` is clean.

### Checks

| Command | Result |
|---|---|
| `pnpm exec tsc --noEmit -p qa/tsconfig.json` | Clean. The desktop `typecheck` script's first step failed mid-pass on the voice lane's in-flight badge test edits, not on these files; it was clean again once 060e23d landed. |
| `pnpm exec tsx scripts/contrast.ts` | All pairs pass. |
| Scratch runner over the five `*-wide` visits only (`qa/scratch/wide-95-layout/run-wide.ts`, port 1521) | `expert-wide` 2.1 s, `guided-wide` 23.4 s, `coverage-wide`, `chat-wide`, `daily-wide` all pass. |
| `pnpm exec tsx qa/snap.ts --port 1521 --only watch --out qa/screenshots/wide-95/watch` | 193 shots, exit 0 (`coverage-wide` included). |
| First run of `--only expert`, `guided`, `chat`, `daily` | Each failed before its wide visit on the old badge pins (`Written on this Mac by Apple Intelligence. Not verified.`, `.chat-badge`): the bundle already carried the voice lane's badge removal while `harness.ts` still pinned it. Not a layout defect. |
| Rebuilt on 060e23d and rerun, `--only expert`, `guided`, `chat`, `daily` | 241, 242, 317 and 61 shots, all exit 0, no layout warning; `expert-wide`, `guided-wide`, `daily-wide` and `chat-wide` captured at 1512x900 light. |
| `pnpm exec tsx qa/axe.ts --port 1521` (every walk, on 060e23d) | Exit 0: 32 moderate `page-has-heading-one` on the 320 px watch-window states, 0 serious or critical, none on a wide shot; the same count as the 422795e baseline. |
| `pnpm exec tsx qa/motion.ts --port 1521` | Exit 0, "every moment measured". |
| `pnpm exec tsx qa/webkit.ts --port 1521` | Exit 0: the chat opening and the first frame after Enter in WebKit. |
| Accept strip on a finding left alone (`qa/scratch/wide-95-layout/probe-accept.ts`) | `.detail > .accept-strip` 250+820 at 1100, 1512 and 2200, so the strip follows `--expert-measure`. |

The preview on 1521 (vite pid 44419) was stopped at the end. No git command was run by this lane; the maintainer's commit 060e23d swept the three CSS files and the first harness and README edits in with the voice lane's work, and the checks table above was run against that commit.

Review fixes (18 October, after the review of this lane): the finding page at 1800 reproduced the maintainer's complaint on the expert side (an 820 px column at x 250 with 730 px blank to its right), so `screens.css` caps `.shell-expert .screen.detail` at the measure plus its padding and centres it (`margin-inline: auto`); measured on a rebuilt static demo (port 1577, `qa/scratch/wide-95-review/probe.ts`): `.screen.detail` 220+880 at 1100, 426+880 at 1512, 570+880 at 1800, 770+880 at 2200, the cards 30 px inside, the 1100 baseline unmoved. Settings' rows ran to the window's edge (a label at x 267 and its switch at 1730 at 1800), so `.screen.settings` takes the same 820 px measure on every `.settings-section`: 250+820 at every width, the switch at 1014. `assertWideExpert` centres the finding page in the area right of the sidebar and holds the Settings sections at the measure; `guided-wide` reaches the end screen by tapping each step's primary until the end title, so the batch's composition no longer pins it (the catalogue's AirDrop change had made the pinned order fail). The dead `.chat-badge` and `.ai-card-foot` rules are gone. The demo's canned chat replies are two short sentences, its explain prose uses the catalogue's consequence sentence and no longer repeats the heading, and the one-item plan reading is one sentence. The chat prompts name the 500-character bound. docs/archive/DESIGN-ITERATION-5.md line 296 ("Settings sections fill the column") is the other session's to date.

## Iteration 5, implementation build 1

Date: 18 October 2026. The watch side of `docs/archive/DESIGN-ITERATION-5.md`: P6 (catalogue rows TL-MAC-032 AirDrop and TL-MAC-034 Internet Sharing become in-app), P7 (the `fix_recipe` intent, `RecipeDocument`, the schema triplet and the prompt sentence), P10 (the Full Disk Access copy on a test build) and P4 (code blocks, step rewrites for 029, 030, 005, 031 and 017). `MACOS_CATALOG_VERSION` is `0.3.1`. The Rust side gains `Arg::GuiService` and a `RemoteAccess.internet_sharing_service` mirror; the security model is unchanged (catalogue rows only, the model names ids, nothing runs without a tap).

### Checks

| Command | Result |
|---|---|
| `cd packages/core && pnpm fixtures:emit` | No fixture changed against the tree (compared to a copy taken before the run); the previous integrator's emit on 0.3.1 already matched. |
| `cd apps/desktop/src-tauri && cargo fmt -- --check` | Clean. |
| `cd apps/desktop/src-tauri && cargo clippy --all-targets` | Exit 0, no warnings. |
| `cd apps/desktop/src-tauri && cargo test` | Exit 0: 512 unit tests passed, 9 ignored; every integration target green, `tests/fix_catalog_contract.rs`, `tests/serde_roundtrip.rs` and `tests/watch_cases_contract.rs` included. |
| `pnpm -r typecheck` | Exit 0 (core, core tests, desktop and `qa/tsconfig.json`). |
| `pnpm -r test` | `packages/core` 90 files, 988 tests, green. `apps/desktop` 130 of 132 files, 1514 of 1524 tests; the 10 failures are in `src/guided/plan.test.ts` (4) and `src/guided/useGuided.steps.test.ts` (6), implementation's files, all from the dev-machine batch growing from 3 to 4 items now that 032 is batchable. Listed under "Left open". |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-a`, `vite preview --port 1433` | Built, preview up in 2 s. |
| `pnpm exec tsx qa/snap.ts --port 1433 --out qa/screenshots/iter5-a --only expert` | 265 shots, exit 0. The previous run had failed on `finding-034-fix`: the admin primary renders as "Turn it off…" (the ellipsis is added when `needsPassword` is true), so the `exact: true` match on "Turn it off" could never see it. The visit now matches `/^Turn it off…$/`. |
| `pnpm exec tsx qa/snap.ts --port 1433 --out qa/screenshots/iter5-a --only watch` | 193 shots, exit 0. |
| `pnpm exec tsx qa/axe.ts --port 1433 --only expert` | Exit 0, 0 violations, 0 serious or critical. |
| Preview on 1433 (vite pid 50409) | Stopped. |

### Shots added, watch region of `qa/harness.ts`

`finding-032-fix` (dev machine, the AirDrop finding with its in-app card and the primary "Turn it off", no password caption), `finding-034-fix` (`fail=034`, the Internet Sharing finding, primary "Turn it off…" with "macOS will ask for your password."), `finding-ssh-keys` (TL-MAC-029, the fold opened, two `figure.code-block` per step line, the "Asks you to type" and "Older .pem keys need -m PEM" captions), `finding-sip` (`fail=005`, one block in the open card, no fold, no caption), `fix-sheet-what-will-run` (`dev=1`, the sheet's `details.fix-plan` open, one block, the "Needs your password" caption), `settings-permissions-dev` (`bundled=0`, "This is a test build, so it is not listed." and the `pnpm desktop:app` line). All at 1100x760 and 900x600, light and dark. The code blocks are unstyled in these shots until the layout lane's `.code-block` CSS lands; that is expected and not a failure.

### Strings, P6

| Where | Before | After | Chars | Syl/word |
|---|---|---|---|---|
| TL-MAC-032 `fix.apply.confirmTitle` | (deep_link, none) | Turn AirDrop off? | 18 | 1.33 |
| TL-MAC-032 `fix.apply.confirmVerb` | (none) | Turn it off | 11 | 1.00 |
| TL-MAC-032 `fix.apply.confirmNote` | (none) | AirDrop and Handoff restart for a moment. | 41 | 1.57 |
| TL-MAC-032 `fix.apply.reversible` | (none) | You can pick Contacts Only or Everyone again in System Settings > General > AirDrop & Handoff. | 95 | 1.47 |
| TL-MAC-032 `guided.verb` | Show me where | Turn it off | 11 | 1.00 |
| TL-MAC-032 `guided.where` | Under "AirDrop", choose "Contacts Only". | null | | |
| TL-MAC-032 `fix.summary` | Set AirDrop to Contacts Only, or turn it off, in the AirDrop & Handoff settings. | Turn AirDrop off. | 17 | 1.33 |
| TL-MAC-034 `fix.apply.confirmTitle` | (deep_link, none) | Keep its internet to itself? | 28 | 1.60 |
| TL-MAC-034 `fix.apply.confirmVerb` | (none) | Turn it off | 11 | 1.00 |
| TL-MAC-034 `fix.apply.reversible` | (none) | You can turn it back on in System Settings > General > Sharing > Internet Sharing. | 82 | 1.33 |
| TL-MAC-034 `guided.verb` | Show me where | Turn it off | 11 | 1.00 |
| TL-MAC-034 `guided.where` | Switch "Internet Sharing" off. | null | | |
| TL-MAC-034 `fix.summary` | Turn off Internet Sharing in the Sharing settings. | Turn Internet Sharing off. | 26 | 1.50 |
| `run.rs` prompt_for TL-MAC-034 (macOS dialog) | (none) | Talos Labs wants to turn Internet Sharing off. | 46 | 1.50 |
| `docs/RULES.md` rows 032 and 034, in-app column | settings link, watch `remoteAccess` | apply, 2 steps, recheck `remoteAccess`; guided verb "Turn it off"; 032 side effects workflow | | |
| `docs/design/SECURITY-DETAILS.md` :191 and :216 | Sixteen rules / 14 rules | Eighteen rules (adds 032, 034) / 16 rules | | |

Deviations recorded by the builder: 032's confirmTitle keeps the question mark because `test/engine/fix-catalog.test.ts` requires it on every in_app row; 032's confirmNote carries the sheet line since `FixSheet.tsx` reads `apply.confirmNote`; `fix/plan.rs` and `state.rs` were edited for the `Arg::GuiService` match arm and the `internet_sharing_service` mirror; `Arg::placeholder` returns `String`; the 032 and 034 rechecks are `remoteAccess` only.

### Strings, P7

| Where | Before | After | Chars |
|---|---|---|---|
| `CHAT_INSTRUCTIONS_BLOCK` (`packages/core/src/explainer/remote.ts`), model prompt, not person-facing | (absent) | To fix several things at once, name one fix_recipe intent with ruleIds from allowed.batch and say in one short line each why you chose them; name no order. | 157 |

Deviations: `fix_recipe` sits right after `fix_batch` in `INTENT_KINDS`, the fixture enum and the Rust `CHAT` constant; the validator keeps every `allowed.fix` id on the intent and `buildRecipe` sorts them into `later` from the plan step's shape; `RecipeDocument.run` is `intent.ruleIds` intersected with `allowed.batch`; `RECIPE_LIMITS { maxRun: 16, maxLater: 32, maxLocked: 36 }` lives in `recipe.ts`.

### Strings, P10 and P4

| Where | Before | After | Chars | Syl/word |
|---|---|---|---|---|
| `Settings.tsx` DEV_BUILD_FDA_COPY | This is a development build, so it is not in the list. Press the + button and add the app that launched it (your terminal or editor), or build the app bundle. | This is a test build, so it is not listed. | 42 | 1.10 |
| `Settings.tsx` DEV_BUILD_FDA_HOW (new) | | Build the app (pnpm desktop:app) and switch Talos Labs on, or add the app that launched it with +. | 98 | 1.22 |
| `Settings.tsx` BUNDLED_FDA_COPY (new) | | Listed as Talos Labs. | 21 | 1.50 |
| `Settings.tsx` developer switch | Show Terminal commands next to fixes | deleted | | |
| `CodeBlock.tsx` ADMIN_CAPTION (new) | | Needs your password | 19 | 1.33 |
| `CodeBlock.tsx` INTERACTIVE_CAPTION (new) | | Asks you to type | 16 | 1.00 |
| `CodeBlock.tsx` CopyButton aria-label | Copy command / Copy command N | Copy command N | | |
| `FixCard.tsx` TERMINAL_LABEL | In Terminal / If you prefer Terminal | In Terminal | 11 | 2.00 |
| `FixCard.tsx` TERMINAL_HINT, TERMINAL_ONLY_HINT | Part of this fix needs Terminal. ... / This fix is done in Terminal. ... | deleted | | |
| `FixCard.tsx` interactive note | Prompts for input | Asks you to type | 16 | 1.00 |
| `FixSheet.tsx` admin note | as administrator | Needs your password (lock icon) | 19 | 1.33 |
| `fix-copy.ts` SSH_ADD_NOTE | If you use the key often, ssh-add --apple-use-keychain stores the passphrase in the Keychain. Talos Labs does not run it. | deleted | | |
| `fix-copy.ts` PEM_NOTE (new) | | Older .pem keys need -m PEM on the Step 1 line. | 47 | 1.10 |
| tl-mac-029 step 1 | Open Terminal and run the command shown for each key. It asks for the old passphrase (press Return if there is none) and then for a new one, twice. | Run the line under Step 1 for each key. It asks for the old passphrase (Return if none), then a new one twice. | 110 | 1.14 |
| tl-mac-029 step 2 (old) | For .pem and PKCS#8 keys the command includes -m PEM or -m PKCS8 ... | deleted (PEM_NOTE caption) | | |
| tl-mac-029 step 2 | Choose a passphrase you can remember; a few unrelated words works well. | Pick a passphrase you can remember; a few unrelated words works well. | 69 | 1.50 |
| tl-mac-029 step 3 | To avoid typing it every time, run ssh-add --apple-use-keychain with the key path once, and the Mac keychain will supply it. | To stop typing it every time, run the line under Step 3 once per key. | 69 | 1.29 |
| tl-mac-030 step 1 | Make the folder itself private with the first command, so only your account can open it. | Make the folder itself private with the line under Step 1, so only your account can open it. | 92 | 1.41 |
| tl-mac-030 step 2 | Run the second command for each key listed in the evidence, so only your account can read it. | Run the line under Step 2 for each key listed in the evidence, so only your account can read it. | 96 | 1.32 |
| tl-mac-005 step 1 | Save your work and shut the Mac down. + Press and hold the power button until Loading startup options appears, then choose Options and Continue. | Shut the Mac down, then hold the power button until Options appears and choose Continue. | 88 | 1.40 |
| tl-mac-005 step 2 | In the menu bar choose Utilities, then Terminal. + Type csrutil enable and press Return, then restart the Mac from the Apple menu. | In Recovery, open Utilities, then Terminal, and run the line below. | 67 | 1.91 (expert) |
| tl-mac-005 step 3 (new) | | Restart from the Apple menu. | 28 | 1.60 |
| tl-mac-031 step 3 | 498-character per-tool recipe | For a tool's own config file, keep the line and swap the secret for a short-lived one. | 86 | 1.29 |
| tl-mac-031 step 5 | Run chmod 600 on the file and keep it out of dotfile repositories and unencrypted backups. | Run the line under Step 5 so only you can read the file. | 56 | 1.25 |
| tl-mac-017 step 2 | Advanced, optional: an administrator can enforce the 15-character minimum from Terminal with the pwpolicy tool and a CIS policy file. | An administrator can raise the minimum with a management profile. Talos Labs does not change it. | 96 | 1.75 (expert) |
| `docs/design/SECURITY-DETAILS.md` Known limits, `README.md` Known limitations | | On a development build Full Disk Access belongs to Terminal, the responsible app; only the bundled app gets its own row. | | |
| `docs/design/SECURITY-DETAILS.md` :233 | | The command block is shown without Developer mode; the Copy button copies the display text, which never reaches the engine. | | |

Deviations: the two Full Disk Access lines are gated on `status !== 'granted'`; tl-mac-017 step 2 says "management profile" because the pwpolicy minimum has no System Settings control; `FixCardProps` keeps the unused `developer` prop because `screens/FindingDetail.tsx` passes it; `CopyButton` is a sibling of each `pre` inside `figure.code-block`; tl-mac-031 step 2 (160 chars) and tl-mac-017 step 1 (128) still exceed section 4's 110-character budget.

### Left open

- `apps/desktop/src/guided/plan.test.ts` and `src/guided/useGuided.steps.test.ts` (implementation): 10 failures from the dev-machine batch going from 3 to 4 (032 joins 002, 003, 011). `plan.test.ts:19` expects `{ total: 8, forYou: 4, showWhere: 4 }` (now forYou 5, showWhere 3); `:54` expects `['TL-MAC-002', 'TL-MAC-003', ...]` (now has 032 second); `:75` expects `ruleIds: ['TL-MAC-002', ...]` of two; `:92` expects kind `'fix'` (now `'batch'`). `useGuided.steps.test.ts:109` expects `'2 of 3 fixed.'` (now `'2 of 4 fixed.'`); `:135` expects `'Done. 3 things fixed.'` (now `'3 of 4 fixed.'`); `:165` a 2-item list (now 3); `:242` expects `['batch', 'show:TL-MAC-032', ...]` (032 is in the batch); `:272` expects 9 (now 8).
- `docs/design/SECURITY-DETAILS.md`: the Boundary 1 Launchctl row (:31) does not list the read-only `print system/com.apple.NetworkSharing`; the FixBin list (:192) and the bound-slot sentence (:195) do not name `Arg::GuiService`; :179 ("The model has no tools") lacks the section 8 sentence on `fix_recipe`.
- `README.md:91` still says "14 of the 16 in-app rules" (now 16 of 18). `apps/desktop/src/adapters/tauri-fix.ts:39` comment still says 14 batchable rules (now 16).
- Root `package.json` has no `desktop:app` forwarding script; `pnpm desktop:app` works from `apps/desktop` or via `pnpm --filter @talos/desktop desktop:app`.
- `src/styles/components.css`: `.command-list`, `.command`, `.command code` and `.command-note` are unused once `.code-block` lands (layout lane).
- `docs/RULES.md` rows 017 and 031 still describe pwpolicy, aws configure sso and chmod 600 prose.
- `screens/FindingDetail.tsx` still passes `developer` to `FixCard`; drop it with the prop.
- `qa/scratch/bundled/shots.ts:6` carries the old dev-build sentence.
- Real Mac only: none of the 032 or 034 command lines was run here (kickstart taking effect, bootout stopping a running share, exit 3 as the only tolerated code, the `launchctl print` shapes the parser expects); the "Talos Labs" row appearing for the bundle from `pnpm desktop:app`.
- Open question 1 of the doc stands: the 032 fix sets Off, stricter than the pass condition (Contacts Only passes); the pane stays one tap away via `fix.settingsPane`.

No git command was run by this lane.

### Review fixes

Date: 18 October 2026, the same tree. `parse_launchctl_print` (`collect/macos/remote_access.rs`) now returns true only on `state = running`, false on `state = not running` or "Could not find service", and null for any other shape; `launchctl print system/com.apple.NetworkSharing` run read-only on this Mac (27.0.1, Internet Sharing off) exits 0 with `state = not running`, which the old parser read as loaded, so TL-MAC-034 failed on every Mac. The Rust test `launchctl_print_reads_running_idle_missing_and_junk` pins that dump as false and the `running` variant as true; `system-state.ts`, RULES.md row 034 and the SECURITY-MODEL Launchctl row (:31) say the same. TL-MAC-034 adds the evidence row `internetSharingServiceLoaded` ("Internet Sharing service running", bool, whenever launchctl answered), so a fail with the switch off is explained; `sideEffects` is `workflow` with the confirm note "Devices that share this Mac's internet drop off." (49 chars, 1.50; the reviewer's "Devices using this Mac's connection go offline." scores 1.86 by the counter). The 034 row in `fix/catalog.rs` keeps the NAT write and the bootout with a comment recording what is verified (print exits 113 when not bootstrapped) and what is not (the bootout against a running share, its exit code); with the parser fix the recheck passes after a reboot, so the admin-dialog loop is gone. `Arg::GuiService` falls back to `gui_domain()` from `getuid()` (moved to `plan.rs`) instead of expanding to `/com.apple.sharingd`. `readRecipe` (`explainer/validate.ts`) drops a `fix_recipe` with no id in `allowed.batch`, and the post-filter strips a `fix_rule` only when its id is in the recipe's batchable set, so the unlicensed single 002 and a licensed 022 keep their own card; `test/chat/validate.test.ts` pins both and the `ChatIntent.ruleIds` comment says only `buildRecipe(...).run` reaches `fix_preview_batch`. SECURITY-MODEL.md :163 (seventeen intents), :179 (the recipe sentence), :192 and :193 (the sharingd kickstart and `Arg::GuiService`), :220 (013, 030, 032) and :230 (the "What can never happen" line) carry the section 8 wording. TL-MAC-032: `guided.done` "Done. AirDrop is off, so nobody can send you files." (51, 1.40), the sheet's `doneLabel` says the same for 032 and "Done. The key has a passphrase." (31, 1.17) for 029, step 3 (the "is fine" line) is gone, step 2 is "If you never use AirDrop, choose No One; that is what Turn it off does." (71, 1.13), reversible "You can pick Contacts Only again in the same pane." (50, 1.30). TL-MAC-029's three `ssh-add` lines are `interactive: true`, so Step 3 carries "Asks you to type". `RenderedCommand` carries `appliesTo`, and `codeLinesByStep` captions only the line filled from `pemKeyPath` with the reworded `PEM_NOTE` "This line keeps the .pem format so other tools can still read the key." (70, 1.14). RULES.md rows 017, 029, 030, 032 and 034, README :91 (16 of 18) and the `MAX_BATCH_RULES` comment (16) are updated; `pnpm fixtures:emit` regenerated `watch-cases.json` (the 029 interactive flags, the 032 strings, the 034 evidence row) and the evaluate snapshot was updated for the same lines. Checks: `cargo fmt -- --check` clean, `cargo clippy --all-targets` 0 warnings, `cargo test` 512 passed and 9 ignored with every integration target green, `pnpm -r typecheck` exit 0, `packages/core` 988 of 988, `apps/desktop` 1514 of 1524 with the same 10 failures in implementation's `guided/plan.test.ts` and `guided/useGuided.steps.test.ts` listed above (the `demo.test.ts` failure the review named no longer reproduces). Left for the integrator: those 10 expectations; `qa/harness.ts:518` filters the ssh-keys caption on "Older .pem keys need -m PEM" and must read "keeps the .pem format"; `guided/screens/PermissionStep.tsx:21` (B's file) still shows `PERMISSION.where` before the test-build line; `styles/components.css:1108-1141` is B's; `PRODUCT_LABELS` is not landed, so `fix.summary` "Turn Internet Sharing off." scores 1.75 raw; `fixtures:emit` also rewrote `chat-instructions.txt`, whose one changed line is the other session's 500-character sentence from its uncommitted `remote.ts`.

## Iteration 5 part 1: simple and wide

Date: 18 October 2026. Final check of the maintainer's three items of 2026-10-18 that sit in this session's files (TASKS rows 30, 31 and 32; the brief's "new row 27" would collide with the existing code-blocks row, so the three state cells were updated instead). The shots are under `apps/desktop/qa/screenshots/simple-wide` (static demo build `/tmp/talos-demo-dist-95-final`, preview on port 1523, vite pid 64242).

### the maintainer's three items

| Item | What changed |
|---|---|
| "Explanations are too verbose; keep things super simple" | The `CHAT`, `ACTIVITY` and `EXPLAIN` blocks of `apps/desktop/src/guided/copy.ts` cut to one idea per sentence (`PLAN`, `END` and `STATUS` were read and already hold one short sentence per string). The chat prompts (`CHAT_INSTRUCTIONS_BLOCK` in `packages/core/src/explainer/remote.ts`, `ON_DEVICE_CHAT_SENTENCE` in `on-device-prompt.ts`) and the explain prompts (`system-prompt.ts`, `on-device-prompt.ts`) ask for at most two short sentences and name the bound; `packages/core/fixtures/chat-instructions.txt` re-emitted. The demo's canned replies (`disk`, `leave_disk`, `cannot`, `too_many`, `greeting`) and its explain prose (`demo-explainer.ts`: the catalogue's consequence sentence, no repeated heading, a one-sentence single-item plan reading) shortened to fit. |
| "The UI is not responsive at full width" | CSS only (`styles/screens.css`, `components.css`, `accept.css`). The guided column was already centred in HEAD (`guided.css` `width: min(var(--guided-width), 100%); margin: 0 auto`, the spiral band clipped), so the maintainer's shot was the pre-seamless state. The expert side had `.expert-grid` and `.findings-layout` capped at 820 px and `.expert-head` at 870 px, pinning the Overview, the Findings list and the toolbar left; the finding page sat at x 250 with 730 px blank at 1800 and Settings rows ran to the window's edge. Now: the Overview and Findings fill the width minus the sidebar (250+1232 at 1512, 250+1520 at 1800, 250+1920 at 2200), the finding page is centred right of the sidebar at an 820 px measure (`.screen.detail` 426+880 at 1512, 570+880 at 1800), Settings sections hold the measure (250+820 at every width), no sideways scroll anywhere. Harness: `assertWide` with `expert-wide`, `guided-wide`, `coverage-wide`, `chat-wide`, `daily-wide` at 1512x900 light; the end screen and the Overview again at 1800x1000. |
| "Do not add written by Claude, not verified" | No model block in the main window draws the badge: chat turns (`ChatModel.tsx`), the plan reading, step lines, end reading and daily paragraph (`GuidedModelBlock.tsx`), the explainer prose (`ExplainPanel.tsx`, `AiCard.tsx`), the investigation line (`ActivityList.tsx`). The model's voice keeps its left rule and names its provider only in `data-provider`; `assertNoBadge` refuses any badge on every shot. `docs/design/SECURITY-DETAILS.md` Boundary 3 carries the maintainer decision (the person is told once, at connection time, that the app delegates its explanations and suggestions to that model and does not verify them). The connect-time sentence itself is still owed by the recipe session (`docs/archive/DESIGN-ITERATION-5.md` section 6); until it lands no screen says it. The watch window's short badge (`src/watch/**`) and the fishy Details line (`src/guided/fishy/DetailsDisclosure.tsx`) keep theirs, forbidden files for this session. |

### Copy cuts, before and after

| Key | Before | After |
|---|---|---|
| `CHAT.guard` | I can't read file paths or typed instructions. Say it in words and I'll answer. | I can't read file paths or instructions. Say it in words. |
| `CHAT.busyExplain` | I'm still explaining the last one. Stop it, or give me a moment. | I'm still on the last one. Stop it, or wait a moment. |
| `CHAT.tooLong` | That was too much for this Mac in one go. Ask a shorter question. | Too much for this Mac in one go. Ask a shorter question. |
| `CHAT.chips.whatFirst` | What should I do first? | Where do I start? |
| `ACTIVITY.chips.watchCloser` / `remindTomorrow` | Watch closer for an hour / Ask me again tomorrow | Watch closer / Ask again tomorrow |
| `ACTIVITY.remind.tomorrow` | OK. I'll bring this up tomorrow when you open me: {headline}. | OK. I'll bring it up tomorrow: {headline}. |
| `ACTIVITY.writeUp.lead` | Here is a plain summary you can send. It has no file names or settings paths in it. | A plain summary you can send. No file names or settings paths. |
| `ACTIVITY.refuse.cannot_from_here` | I can't stop it by name. I can switch off the start-up entry it uses, if it has one. | I can't stop it by name. I can switch off its start-up entry, if it has one. |
| demo `whyItMattersForYou` | "{failTitle}. {situation} ..." | Because {situation}, this is worth sorting out. |

Caps: chat reply 500 characters (`CHAT_LIMITS.maxReplyChars`, enforced in `readReply`), explain fields 240 (`EXPLAINER_LIMITS.maxExplainFieldChars`), checkup summary 300 (`CHECKUP_LIMITS.maxSummaryChars`, the Swift guide's bound; the prompts ask for 240), step line 160 (unchanged: `CHECKUP_JSON_SCHEMA` and the Rust parity test pin it, the brief's 120 is not in the tree). `CHECKUP_JSON_SCHEMA` still says 600 for the summary because `tests/explainer_schemas_contract.rs` compares the Rust constant to the fixture and `ai/schemas.rs` is forbidden here; the validator's 300 is the effective cap.

### Checks on the final tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | Exit 0 (core, core tests, desktop, `qa/tsconfig.json`). |
| `pnpm -r test` | `packages/core` 90 files, 988 tests, green. `apps/desktop` 130 of 132 files, 1514 of 1524 tests: the 10 failures are `src/guided/plan.test.ts` (4) and `src/guided/useGuided.steps.test.ts` (6), all re-pins from TL-MAC-032 joining the dev-machine batch (`forYou` 5 not 4, `ruleIds` with 032 second, "2 of 4 fixed.", "Done. 4 things fixed.", steps `["batch", "permission:full_disk_access", "paywall", "show:TL-MAC-032", "show:TL-MAC-003"]`, total 8 not 9). The re-pin was prepared and the edit to those two files was refused by this session's permission classifier; the exact new values are listed here for whoever applies them. |
| `cd apps/desktop/src-tauri && cargo test` | Exit 0, every target green (untouched by this pass). |
| `cargo clippy --all-targets -- -D warnings` | Exit 0, no warnings. |
| `cargo fmt --check` | Clean. |
| `pnpm --filter @talos/desktop build` | Built (the 500 kB chunk warning as before). |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95-final`, `vite preview --port 1523` | Built, preview up. |
| `pnpm exec tsx scripts/contrast.ts` | All pairs pass. |
| `pnpm exec tsx qa/webkit.ts --port 1523` | Exit 0: the chat opening and the first frame after Enter in WebKit. |
| `pnpm exec tsx qa/snap.ts --port 1523 --out qa/screenshots/simple-wide` (whole walk, first run) | The expert walk completed (every expert shot refreshed, `expert-wide` passed at 1512 and 1800). Stopped in `walkGuided` at `guided-batch-confirm`: the pin "I can fix 3 things for you now." no longer matches, TL-MAC-032 is in the batch since catalogue 0.3.1. Not a layout or copy defect. |
| Re-pins in `qa/harness.ts` (measured with `qa/scratch/final-95/probe-batch.ts`, git-ignored) | `guided-batch-confirm` and `guided-ask-accept-batch` "I can fix 4 things for you now."; `guided-batch-done` "Done. 4 things fixed." and `fixPreviewBatch` `["TL-MAC-002", "TL-MAC-032", "TL-MAC-003", "TL-MAC-011"]`; `guided-batch-partial` "2 of 4 fixed."; `guided-end-all-done` no longer expects the AirDrop step after the backup (it is fixed inside the batch). `qa/README.md` line 185 names the four rules. `tsc -p qa/tsconfig.json` clean. |
| `--only guided` rerun and `--only ai`, `watch`, `accept`, `chat`, `daily` | `--only guided` on the re-pinned harness: 242 shots, exit 0 (`guided-wide` included). The other five were still running (ai at 53 shots, no error) when this report had to be returned; their exit codes are not recorded here. Re-run `cd apps/desktop && pnpm exec tsx qa/snap.ts --port 1523 --out qa/screenshots/simple-wide --only guided` (and the five others) against a preview of `/tmp/talos-demo-dist-95-final` to finish. |
| `pnpm exec tsx qa/axe.ts --port 1523` (first run) | Exit 1 on the same old `guided-batch-confirm` pin, before any serious or critical violation; not rerun on the re-pinned harness. |
| `pnpm exec tsx qa/motion.ts --port 1523` | Not run: it is timing-sensitive and was held until the walks finished. |

### Read on screen

`expert-wide-light-1512.png` (the Overview: both columns use the width, Rescan at the far right), `guided-wide-light-1512.png` (the all-done end centred, the spiral band clipped at the right edge), `chat-wide-light-1512.png` (the composer and the chip row aligned with the column at x 476), `coverage-wide-light-1512.png` (What I watch centred), `chat-model-cards-light-1100.png` (the model turn under its left rule, no badge, two paragraphs), `guided-end-brief-light-1100.png` (the end reading, two sentences, no badge), `explain-free-light-1100.png` (the finding page at the 820 px measure).

### Left open

- The 10 desktop test re-pins above (`plan.test.ts`, `useGuided.steps.test.ts`).
- The walks, axe and motion on the re-pinned harness, as in the table.
- The connect-time disclaimer sentence (recipe session, DESIGN-ITERATION-5 section 6); the watch window's and the fishy Details badges; `CHECKUP_JSON_SCHEMA` 600 with `ai/schemas.rs`; `docs/archive/DESIGN-ITERATION-5.md` line 296 ("Settings sections fill the column") now disagrees with the Settings measure.
- `qa/screenshots/simple-wide` and `qa/scratch/final-95` are git-ignored; keep as the record or delete.

No git command was run by this check.

## Iteration 5, implementation copy pass (P9)

Date: 18 October 2026. Integration check of DESIGN-ITERATION-5 section 4, implementation's half: the catalogue cuts (packages/core/src/rules/macos, catalogue 0.3.2), `PRODUCT_LABELS` in packages/core/src/guided/words.ts, the copy-budget tests (packages/core/test/engine/{catalog,guided-strings}.test.ts, new apps/desktop/src/app/labels.test.ts), the labels.ts bodies and the screen constants (Settings, Welcome, FindingDetail, Overview). implementation's files (guided/copy.ts, copy.test.ts, src/chat, src/styles, qa/harness.ts) were not touched. No git command was run.

### Checks

| Command | Result |
|---|---|
| `cd packages/core && pnpm fixtures:emit` | 13 fixtures written. watch-cases.json, chat-instructions.txt and watch-instructions.txt carry the 029 and 032 titles and catalogue 0.3.2; no test moved after the re-emit. |
| `pnpm -r typecheck` | Exit 0 (core, core tests, desktop, `qa/tsconfig.json`). |
| `pnpm -r test` | `packages/core` 90 files, 996 tests, green. `apps/desktop` 133 files, 1531 tests, green (labels.test.ts 6, screens.test.ts and copy.test.ts included). |
| `cd apps/desktop/src-tauri && cargo test` | Exit 0: 512 passed, 9 ignored, every target green, the fixture contracts (`watch_cases_contract`, `serde_roundtrip`) among them. |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-a9`, `vite preview --port 1434` | Built (the 500 kB chunk warning as before), preview up, killed after the walk. |
| `pnpm exec tsx qa/snap.ts --port 1434 --out qa/screenshots/iter5-a9 --only expert` | 13 of the 55 expert visits captured (52 files: welcome, overview, findings, finding-free, finding-locked, lock-licence-pasted, settings-reduced, settings-dev-on, window-inactive, chat-from-sidebar). Stopped at `explain-free` on the `qa/harness.ts:356` pin of the old lock body; the new body is on screen (`finding-locked-dev-machine-light-900.png`). Not a layout or copy defect; the re-pins are listed below. |
| Means script over `MACOS_CATALOG.rules` (tsx, not kept) | The before and after figures below. |
| Em-dash grep over every implementation file | None. |

### Before and after, the doc's two figures

| Measure | Before (DESIGN-ITERATION-5 section 4) | After |
|---|---|---|
| `fix.steps`, mean words per step | 16.8 | 13.3 over 89 steps; longest 23 words and 110 characters; every rule at three steps or fewer except 031 (five, the named exception) |
| `explanation`, mean characters | 296 | 185 over 36 rules; longest 235, shortest 119; none over 240; 031 and 035 keep three sentences (named) |
| `fix.summary`, mean characters | not measured before | 48; longest 67 (cap 70) |
| `fix.verify`, mean characters | not measured before | 57; longest 79 (cap 80) |
| `guided.why`, mean characters | not measured before | 56; longest 77 (cap 90) |

Caps now held by tests: `guided.why` 90 (was 110), `guided.done` 50 and one sentence, `guided.where` 90 and two sentences, `explanation` 240 with no sentence over 120, `fix.summary` 70 under the 1.6 counter, `fix.steps` three at 110 each, `fix.verify` 80, `fix.reversible` 80, `confirmTitle` 40, labels.ts bodies and the named screen constants 120 with no sentence over 80. The never-words (safe, protected, secure, clean, fine) are refused across every catalogue field and every labels.ts table. `PRODUCT_LABELS` is stripped before every 1.6 count in core; copy.test.ts still has to import it (left open, implementation).

### Strings, catalogue

Counter: `syllablesPerWord` (apps/desktop/src/guided/copy.test.ts:22, the same function in packages/core/test/helpers.ts), with `PRODUCT_LABELS` stripped where the field is under the counter (guided.why, guided.headline, fix.summary). Fields marked exempt are shown for information.

| id | field | before | after | characters | counter |
|---|---|---|---|---|---|
| 001 | guided.where | Click "Turn On" next to FileVault. Write down the recovery key it shows you. Your Mac may restart. | Click "Turn On" next to FileVault and write down the recovery key. Your Mac may restart. | 98 → 88 | 1.38 exempt |
| 001 | explanation | FileVault scrambles everything on your disk so it can only be read with your password. Without it, anyone who takes the Mac, or just its drive, can read your files by plugging it into another computer. It is the single most important setting on a laptop that ever leaves the house. | FileVault scrambles everything on your disk so it can only be read with your password. Without it, anyone who takes the Mac, or just its drive, can read your files from another computer. | 281 → 186 | 1.48 exempt |
| 001 | fix.summary | Turn on FileVault in System Settings and keep the recovery key somewhere safe. | Turn on FileVault and write down the recovery key. | 78 → 50 | 1.38 |
| 001 | fix.steps[2] | Click Turn On and enter your password when asked. | Click Turn On, enter your password and write down the recovery key it shows you. | 49 → 80 | 1.33 exempt |
| 001 | fix.steps[3] | Choose how to keep the recovery key. Writing it down and storing it away from the Mac is the simplest option. | (deleted) | 109 → 0 | |
| 001 | fix.verify | Privacy & Security > FileVault shows FileVault as on. Run the check-up again; this check passes. | Privacy & Security shows FileVault as on and the check-up passes. | 96 → 65 | 1.90 exempt |
| 002 | explanation | The firewall decides which programs may accept connections from other computers on the network. With it off, any program that opens a port is reachable from the cafe Wi-Fi or hotel network you are on. Turning it on costs nothing and most apps never notice. | The firewall decides which programs may accept connections from other computers on the network. With it off, any program that opens a port is reachable from the cafe Wi-Fi or hotel network you are on. | 256 → 200 | 1.57 exempt |
| 003 | explanation | Stealth mode makes your Mac ignore the probes that attackers and automated scanners send to find computers on a network. With it off, your Mac answers those probes and confirms it is there. It is a small change that makes you a less obvious target on shared Wi-Fi. | Stealth mode makes your Mac ignore the probes that attackers and automated scanners send to find computers on a network. With it off, your Mac answers those probes and confirms it is there. | 264 → 189 | 1.45 exempt |
| 003 | fix.summary | Enable stealth mode in the firewall options. | Turn on stealth mode in the firewall options. | 44 → 45 | 1.38 |
| 004 | explanation | Gatekeeper checks that an app comes from the App Store or from a developer Apple knows before it is allowed to open. With that check off, a download that pretends to be a document or an installer can run without any warning. Keeping it on is the main thing that stops malware from being double-clicked into life. | Gatekeeper checks that an app comes from the App Store or from a developer Apple knows before it is allowed to open. With that check off, a download that pretends to be a document or an installer can run without any warning. | 312 → 224 | 1.50 exempt |
| 004 | fix.summary | Set Allow applications from to App Store & Known Developers. | Allow apps from the App Store and known developers only. | 60 → 56 | 1.50 (the doc's line scores 1.78) |
| 004 | fix.verify | Privacy & Security shows App Store & Known Developers under Allow applications from. | Allow applications from shows App Store & Known Developers. | 84 → 59 | 1.88 exempt |
| 005 | guided.why | It stops programs from changing the parts of macOS that keep you safe. | It stops programs from changing the core parts of macOS. | 70 → 56 | 1.30 |
| 005 | explanation | System Integrity Protection, or SIP, stops any program, even one running as an administrator, from changing the core parts of macOS. With it off, malware that gets onto the Mac can dig into the system itself and hide there. It is on by default and there is rarely a good reason to turn it off. | System Integrity Protection, or SIP, stops every program, even an administrator's, from changing the core of macOS. With it off, malware that gets onto the Mac can dig into the system itself and hide there. | 293 → 206 | 1.60 exempt |
| 006 | explanation | XProtect is the malware checker built into macOS. Apple updates its list of known threats quietly through Software Update. If it is missing or its version cannot be read, your Mac may not recognise malware that everyone else is already protected against. | XProtect is the malware checker built into macOS; Apple updates its threat list quietly through Software Update. If it is missing or cannot be read, your Mac may not recognise malware that every other Mac already stops. | 254 → 219 | 1.57 exempt |
| 006 | fix.summary | Run Software Update so macOS restores and updates its built-in protection. | Run Software Update so macOS puts its virus checks back. | 74 → 56 | 1.40 |
| 007 | guided.why | Updates close holes that bad software uses, and fetching them yourself is easy to forget. | Updates close holes that bad software uses, and they are easy to forget. | 89 → 72 | 1.54 |
| 007 | explanation | Most security fixes arrive as updates. When your Mac checks for them and downloads them on its own, you only need to approve the install. With these switches off, nothing happens until you remember to look, and attackers count on people forgetting. | Most security fixes arrive as updates, and with these switches off nothing happens until you remember to look. Attackers count on people forgetting. | 248 → 148 | 1.78 exempt |
| 007 | fix.summary | Turn on automatic checking and downloading of updates. | Let your Mac fetch updates on its own. | 54 → 38 | 1.25 |
| 007 | confirmTitle | Check for and download updates automatically? | Fetch updates on their own? | 45 → 27 | 1.40 exempt |
| 008 | guided.why | A Mac that updates itself stays safe without you thinking about it. | A Mac that updates itself gets each fix without you lifting a finger. | 67 → 69 | 1.46 |
| 008 | explanation | Apple fixes security holes in macOS with each update, and attackers start using those holes as soon as the fix is public. With automatic installs on, your Mac applies updates overnight while it is plugged in. With it off, you stay exposed until you do it by hand. | Apple fixes security holes in macOS with each update, and attackers use those holes as soon as the fix is public. With automatic installs off, you stay exposed until you do it by hand. | 263 → 184 | 1.56 exempt |
| 008 | fix.summary | Turn on automatic installation of macOS updates. | Let macOS updates install on their own. | 48 → 39 | 1.57 |
| 009 | explanation | Security Responses are small, urgent fixes Apple sends between full updates, often for problems already being used in attacks. They install in minutes and rarely need a restart. Leaving this off means the fastest fixes Apple ships never reach you. | Security Responses are small, urgent fixes Apple sends between full updates, often for holes already under attack. Leaving this off means the fastest fixes Apple ships never reach you. | 247 → 184 | 1.76 exempt |
| 009 | fix.summary | Turn on automatic installation of Security Responses and system files. | Let Apple's urgent fixes install on their own. | 70 → 46 | 1.50 |
| 009 | fix.verify | Install Security Responses and system files shows as on in the Automatic Updates sheet. | Install Security Responses and system files shows as on. | 87 → 56 | 1.89 exempt |
| 010 | guided.where | Click "Update Now". Your Mac will restart. Open me again afterwards. | Click "Update Now" and let your Mac restart. Open me again afterwards. | 68 → 70 | 1.50 exempt |
| 010 | explanation | An update is ready but has not been installed. Until it is, your Mac still has whatever problem the update fixes, and the fix itself tells attackers exactly where to look. Installing it usually means a restart and a few minutes of waiting. | An update is ready but has not been installed. Until it is, your Mac still has whatever problem the update fixes, and the fix itself tells attackers where to look. | 239 → 163 | 1.43 exempt |
| 010 | fix.summary | Install the waiting update from Software Update. | Install the update that is waiting. | 48 → 35 | 1.50 |
| 011 | explanation | Apps from the App Store get their own security fixes, separate from macOS. With automatic updates on, they are patched without you doing anything. With it off, an old browser or messaging app can stay vulnerable for months. | Apps from the App Store get their own security fixes, separate from macOS. With automatic updates off, an old browser or messaging app can stay vulnerable for months. | 223 → 166 | 1.64 exempt |
| 011 | fix.summary | Turn on Automatic Updates in the App Store settings. | Let App Store apps update on their own. | 52 → 39 | 1.13 |
| 012 | explanation | When the screen locks, a password should be needed straight away to get back in. If there is a delay, anyone who walks up in that window can use your Mac as you. Setting it to immediately closes the gap. | When the screen locks, a password should be needed straight away to get back in. If there is a delay, anyone who walks up in that window can use your Mac as you. | 203 → 161 | 1.18 exempt |
| 012 | fix.summary | Require the password immediately after the screen saver begins or the display turns off. | Ask for the password as soon as the screen locks. | 88 → 49 | 1.10 |
| 013 | explanation | If you walk away from your Mac, the screen should lock itself before long. With the screen saver set to start after more than 20 minutes, or never, your open email and files stay available to anyone nearby. Twenty minutes or less is the usual recommendation. | If you walk away from your Mac, the screen should lock itself before long. With the screen saver set to more than 20 minutes, or never, your open email and files sit there for anyone nearby. | 258 → 190 | 1.34 exempt |
| 013 | fix.summary | Start the screen saver after 20 minutes of inactivity or less. | Start the screen saver after 20 minutes or less. | 62 → 48 | 1.50 |
| 014 | guided.where | Add a new account marked Administrator, log in as it, then untick "Allow this user to administer this computer" on your own account. | Add a second admin account, log in as it, then untick the admin box on your own account. | 132 → 88 | 1.33 exempt |
| 014 | explanation | An administrator account can install anything and change any setting. If malware or a bad download runs while you are logged in as an administrator, it gets those powers too. Using a standard account day to day means you are asked for an administrator password before anything important changes, which is a useful moment to pause. | An administrator account can install anything and change any setting. If malware or a bad download runs while you are logged in as an administrator, it gets those powers too. | 330 → 174 | 1.63 exempt |
| 014 | fix.summary | Create a separate administrator account and make your daily account a standard user. | Add a second admin account and make your own a normal one. | 84 → 58 | 1.33 |
| 014 | fix.steps[1] | Open System Settings, then Users & Groups, and click Add Account. Choose Administrator and give it a strong password. | In Users & Groups, click Add Account, choose Administrator and set a strong password. | 117 → 85 | 1.54 exempt |
| 014 | fix.steps[2] | Log out and log in as the new administrator account. | Log in as the new account, open the (i) next to your daily account and untick the admin box. | 52 → 92 | 1.32 exempt |
| 014 | fix.steps[3] | Back in Users & Groups, click the (i) next to your daily account and untick Allow this user to administer this computer. | Log back in to your daily account. macOS now asks for the admin password when something needs it. | 120 → 97 | 1.39 exempt |
| 014 | fix.steps[4] | Log back in to your daily account. You will now be asked for the administrator name and password when something needs it. | (deleted) | 121 → 0 | |
| 015 | explanation | The Guest account lets anyone use your Mac without a password. On a laptop that is a way in for anyone who picks it up. Unless you have a specific need for it, keep it off. | The Guest account lets anyone use your Mac without a password. On a laptop that is a way in for anyone who picks it up. | 172 → 119 | 1.24 exempt |
| 016 | explanation | Automatic login means the Mac goes straight to your desktop when it starts, with no password. Anyone who turns it on gets your files, email and saved passwords. It also undoes much of FileVault's benefit, because the disk is unlocked without a password being typed. | Automatic login means the Mac goes straight to your desktop when it starts, with no password. Anyone who turns it on gets your files, email and saved passwords. | 265 → 160 | 1.39 exempt |
| 016 | fix.summary | Set Automatically log in as to Off. | Ask for a password when the Mac starts. | 35 → 39 | 1.13 |
| 017 | explanation | This checks the password rule set on the Mac itself, not your actual password. The security benchmark recommends requiring at least 15 characters, and your Mac does not enforce that, so a short password is allowed. A long passphrase is still the best thing you can choose, whatever the policy says. | This checks the password rule set on the Mac itself, not your actual password. The benchmark asks for at least 15 characters, and your Mac does not enforce that, so a short password is allowed. | 298 → 193 | 1.35 exempt |
| 017 | fix.steps[1] | Choose a login password or passphrase of 15 or more characters. This is good practice even though it does not change the policy. | Choose a login password or passphrase of 15 or more characters. | 128 → 63 | 1.50 exempt |
| 017 | fix.verify | Run the check-up again; the minimum password length shows 15 or more. This check reads the policy, not your password. | Run the check-up again; the minimum password length shows 15 or more. | 117 → 69 | 1.45 exempt |
| 018 | guided.where | Click "Options", then turn on "Block all incoming connections". Or quit the program named in Details. | Click "Options" and turn on "Block all incoming connections", or quit the program. | 101 → 82 | 1.46 exempt |
| 018 | explanation | A program on your Mac is accepting connections from other computers on the network, not only from the Mac itself. On home Wi-Fi that may be fine, but on a cafe or hotel network anyone nearby can try to talk to it. Development servers, databases and media tools often do this without you noticing. | A program on your Mac is accepting connections from other computers on the network, not only from the Mac itself. On a cafe or hotel network anyone nearby can try to talk to it. | 296 → 177 | 1.44 exempt |
| 018 | fix.summary | Quit or reconfigure the listening program, or block all incoming connections in the firewall. | Quit the program, or block all incoming traffic in the firewall. | 93 → 64 | 1.55 ("block all incoming connections" alone scores 1.63) |
| 018 | fix.steps[1] | Find the program named in the evidence. If no name is shown, the port number is the clue: check any development servers, databases or media tools you have running. If you do not use it, quit it or uninstall it. | Find the program by its name or port number (445 is File Sharing). If you do not use it, quit or remove it. | 210 → 107 | 1.23 exempt |
| 018 | fix.steps[2] | Port 445 is File Sharing, shown as launchd or smbd. If you do not share files from this Mac, switch File Sharing off under General, then Sharing. | (deleted, folded into step 1) | 145 → 0 | |
| 018 | fix.steps[4], now step 3 | For a stronger default, open System Settings, then Network, then Firewall, click Options and switch on Block all incoming connections. | Or open Network, then Firewall, click Options and switch on Block all incoming connections. | 134 → 91 | 1.64 exempt |
| 019 | explanation | Remote Login lets someone log in to this Mac over the network using SSH, a text-based remote control. If it is on and your password or key is weak or leaked, an attacker on the same network can get a full session on your Mac. Most people never need it on. | Remote Login lets someone log in to this Mac over the network using SSH, a text-based remote control. If your password or key is weak or leaked, an attacker on the same network gets a full session on your Mac. | 255 → 209 | 1.40 exempt |
| 020 | explanation | Screen Sharing lets another computer see and control your screen over the network. It is handy for a moment of help, but left on it is a way for anyone with your password to use the Mac as if they were sitting at it. Turn it on only when you need it. | Screen Sharing lets another computer see and control your screen over the network. Left on, it is a way for anyone with your password to use the Mac as if they were sitting at it. | 250 → 179 | 1.31 exempt |
| 020 | fix.steps[2] | If Remote Management is on, switch that off first; it includes Screen Sharing, and the Screen Sharing switch stays greyed out until it is off. | If Remote Management is on, switch that off first; it includes Screen Sharing and keeps its switch greyed out. | 142 → 110 | 1.37 exempt |
| 021 | guided.why | Remote Management is for offices and hands your whole Mac to whoever has the key. | Remote Management hands your whole Mac to whoever has the key. | 81 → 62 | 1.22 |
| 021 | explanation | Remote Management is Apple's tool for administrators to control Macs across a network. On a personal Mac it should be off, because it gives whoever can connect full control. It is sometimes left on by an old job or an IT tool. | Remote Management is Apple's tool for administrators to control Macs across a network. On a personal Mac it should be off, because it gives whoever can connect full control. | 226 → 173 | 1.66 exempt |
| 022 | explanation | File Sharing is on and at least one shared folder gives Everyone access, so a guest with no password can open it from the network and read, and often change, what is inside. On a cafe or hotel network that means strangers. | File Sharing is on and a shared folder gives Everyone access, so a guest with no password can open it over the network. On a cafe or hotel network that means strangers. | 222 → 168 | 1.47 exempt |
| 022 | fix.summary | Set Everyone to No Access on the shared folder, or turn File Sharing off. | Set Everyone to No Access on the folder, or turn File Sharing off. | 73 → 66 | 1.46 |
| 022 | fix.steps[1] | Open System Settings, then General, then Sharing, click the (i) next to File Sharing, select the folder shown in the evidence and set Everyone to No Access. | In Sharing, click the (i) next to File Sharing, select the folder shown and set Everyone to No Access. | 156 → 102 | 1.42 exempt |
| 022 | fix.steps[3] | Switching off Allow guest users to connect to shared folders under Users & Groups also keeps guests out, but this check does not read that switch, so the folder stays listed until its Everyone setting changes. | (deleted) | 209 → 0 | |
| 022 | fix.verify | Run the check-up again; the count of folders open to Everyone is 0, or File Sharing is off. | Run the check-up again; no folder is open to Everyone, or File Sharing is off. | 91 → 78 | 1.53 exempt |
| 022 | fix.reversible | You can open it to everyone again in System Settings > General > Sharing > File Sharing. | You can open it to everyone again under General > Sharing > File Sharing. | 88 → 73 | 1.83 exempt |
| 023 | guided.why | Most are fine. It is worth a look in case one is unwanted. | Most are harmless, but it is worth a look in case one is unwanted. | 58 → 66 | 1.21 (never-word "fine" dropped) |
| 023 | explanation | Some programs on this Mac are set to start on their own, in the background, every time you log in or the Mac starts. Most are harmless helpers from apps you installed, but this is also the usual way malware makes sure it keeps running. It is worth looking down the list once and removing anything you do not recognise or no longer use. | Some programs on this Mac are set to start on their own, in the background, every time you log in or the Mac starts. Most are harmless helpers from apps you installed, but this is also the usual way malware makes sure it keeps running. | 335 → 235 | 1.29 exempt |
| 023 | fix.summary | Review the background items and remove any you do not recognise. | Look through the background items and remove any you do not know. | 64 → 65 | 1.33 |
| 023 | fix.steps[3] | Advanced: an item that is not listed there can be removed by deleting the plist file shown in the evidence and restarting the Mac. | Advanced: an item not listed there can be removed by deleting the plist file in the evidence and restarting. | 130 → 108 | 1.68 exempt |
| 024 | explanation | A background item on this Mac is set to run a program that no longer exists, usually left behind by an app that was deleted. That sounds harmless, but the Mac will still try to run whatever appears at that path. An attacker who gets a file there later would have it started for them, with no extra setup. | A background item on this Mac is set to run a program that no longer exists, usually left by a deleted app. An attacker who gets a file there later would have it started for them, with no extra setup. | 304 → 200 | 1.40 exempt |
| 024 | fix.summary | Delete the leftover background item that points at a missing program. | Delete the background item that points at a missing program. | 69 → 60 | 1.50 |
| 025 | explanation | These apps open by themselves every time you log in. That is usually by choice, but an app you forgot about, or one that added itself, keeps running and keeps its access to your files and network. Fewer login items also means a faster start. | These apps open by themselves every time you log in. An app you forgot about, or one that added itself, keeps running and keeps its access to your files and network. | 241 → 165 | 1.42 exempt |
| 025 | fix.summary | Remove login items you do not need from Login Items & Extensions. | Remove the login items you do not need. | 65 → 39 | 1.38 |
| 026 | explanation | There is no backup set up for this Mac. If the disk fails, the Mac is stolen, or ransomware scrambles your files, everything that is not backed up is gone. Time Machine is built in and only needs an external disk or a network drive. | There is no backup set up for this Mac. If the disk fails, the Mac is stolen, or ransomware scrambles your files, everything that is not backed up is gone. | 232 → 155 | 1.33 exempt |
| 026 | fix.steps[3] | Choose the disk and keep Back Up Automatically on. Encrypting the backup is recommended if the disk ever leaves the house. | Choose the disk and keep Back Up Automatically on. Encrypt the backup if the disk ever leaves the house. | 122 → 104 | 1.47 exempt |
| 026 | fix.verify | Time Machine lists the disk and shows a time for the latest backup after the first run. | Time Machine lists the disk and shows a time for the latest backup. | 87 → 67 | 1.23 exempt |
| 027 | explanation | Backups are set up, but the most recent one is more than a week old, or none has completed yet. A backup only protects the work you had done when it ran, so a long gap means days of files, photos and settings that could be lost. Plugging the backup disk in and running a backup now closes that gap. | Backups are set up, but the most recent one is more than a week old, or none has completed yet. A backup only covers the work you had done when it ran, so a long gap means days of files that could be lost. | 298 → 205 | 1.18 exempt |
| 027 | fix.steps[2] | Click the Time Machine icon in the menu bar and choose Back Up Now. If the icon is hidden, turn it on under System Settings, then Control Centre. | Choose Back Up Now from the Time Machine icon in the menu bar, or from its page in System Settings. | 145 → 99 | 1.25 exempt |
| 027 | fix.verify | Time Machine shows a latest backup time within the last week, and the check-up passes while the backup disk is connected. | Time Machine shows a backup within the last week. | 121 → 49 | 1.33 exempt |
| 028 | explanation | A browser extension on this Mac is allowed to read and change every website you visit, including your bank and your email. Extensions are sold and updated by people you have never met, and a popular one can turn bad overnight. Limiting each extension to the sites it needs, or to run only when you click it, keeps the damage small if that happens. | A browser extension on this Mac can read and change every website you visit, including your bank and your email. Limiting it to the sites it needs, or to run only when you click it, keeps the damage small if it turns bad. | 347 → 221 | 1.35 exempt |
| 028 | fix.summary | Limit each extension to the sites it needs, or set it to run only when you click it. | Limit the extension to the sites it needs, or to when you click it. | 84 → 67 | 1.29 |
| 028 | fix.steps[1] | In the browser, open the extensions page (chrome://extensions in Chrome, Brave, Edge and Arc; about:addons in Firefox). | Open the extensions page: chrome://extensions in Chrome, Brave, Edge and Arc, about:addons in Firefox. | 119 → 102 | 1.79 exempt |
| 028 | fix.steps[2] | For each extension named in the evidence, open Details and set Site access to On click, or to the specific sites it needs. Remove extensions you no longer use. | For each extension named, open Details and set Site access to On click, or to the sites it needs. | 159 → 97 | 1.37 exempt |
| 028 | fix.steps[3] | If a browser is listed as not checked, open System Settings, then Privacy & Security, then Full Disk Access, switch on Talos Labs, and run the check-up again. Chrome, Brave, Edge, Arc and Firefox all keep their extension list behind that permission. | If a browser shows as not checked, give Talos Labs Full Disk Access and run the check-up again. | 249 → 95 | 1.33 exempt |
| 029 | title | SSH keys are protected by a passphrase | Your SSH keys have a passphrase | 38 → 31 | 1.17 exempt (failTitle unchanged; never-word "protected") |
| 029 | explanation | An SSH key is a file that logs you in to servers and services such as GitHub without a password. At least one of yours is stored with no passphrase, so anyone who copies the file, through malware, a stolen backup or a shared Mac, can use it as you straight away. Adding a passphrase means the file alone is useless to them. | An SSH key is a file that logs you in to servers and services such as GitHub without a password. At least one of yours has no passphrase, so anyone who copies the file can use it as you straight away. | 323 → 200 | 1.29 exempt |
| 029 | fix.summary | Add a passphrase to each unprotected SSH key. | Add a passphrase to each SSH key that has none. | 45 → 47 | 1.10 |
| 029 | fix.verify | Run the check-up again; the unprotected key count is 0. | Run the check-up again; no key is listed without a passphrase. | 55 → 62 | 1.45 exempt |
| 030 | explanation | Your .ssh folder, or a key inside it, can be read by other accounts on this Mac. The keys in that folder are what log you in to servers and services, so they should be readable by you alone. SSH itself refuses to use a key that is too open, so this also causes confusing login failures. | Your .ssh folder, or a key inside it, can be read by other accounts on this Mac. The keys in that folder log you in to servers and services, so they should be readable by you alone. | 286 → 181 | 1.30 exempt |
| 030 | fix.verify | Run the check-up again; the folder shows as readable by you only and no key is listed. | Run the check-up again; no key or folder is listed. | 86 → 51 | 1.40 exempt |
| 031 | explanation | A shell start-up file (.zshrc, .bashrc, .zprofile, .profile, .env) or a tool's own config file (.npmrc, .netrc, .aws/credentials, .docker/config.json) contains what looks like a password, API key or access token. These files are plain text, get copied into backups and dotfile repositories, and can be read by any program running as you, so a secret in them is easy to leak. Only the kind of secret and the line number were recorded, never the value. | A start-up or tool config file holds what looks like a password or key. These files are plain text, so any program running as you can read them. Only the kind and line number were kept, never the value. | 450 → 202 | 1.28 exempt; named three-sentence exception |
| 031 | fix.summary | Move the secret into the Keychain or swap it for a short-lived credential, then rotate the old one. | Move the secret into the Keychain, then replace the old one. | 99 → 60 | 1.36 |
| 031 | fix.steps[2] | If it is a shell start-up file (.zshrc, .bashrc, .zprofile, .profile, .env): move the value into the macOS Keychain or a password manager, then delete the line. | For a shell start-up file, move the value into the macOS Keychain or a password manager, then delete the line. | 160 → 110 | 1.45 exempt (031 keeps five steps, named) |
| 032 | title | AirDrop is limited to people you know | AirDrop is not open to everyone | 37 → 31 | 1.67 exempt (failTitle unchanged) |
| 032 | guided.done | Done. AirDrop is off, so nobody can send you files. | Done. AirDrop is off, so nobody can send files. | 51 → 47 | 1.44 exempt (also fix-copy.ts doneLabel) |
| 032 | explanation | AirDrop set to Everyone lets any Mac, iPhone or iPad nearby offer this Mac a file or a picture with one tap, and the request pops up over whatever you are doing. In a cafe, on a train or in a hotel that means strangers. Contacts Only keeps the same convenience for the people in your address book. The benchmark asks for AirDrop to be off; this check accepts Contacts Only, because that is the setting most people can live with. | AirDrop set to Everyone lets any Mac, iPhone or iPad nearby offer this Mac a file with one tap. In a cafe, on a train or in a hotel that means strangers. | 428 → 153 | 1.34 exempt |
| 033 | guided.done | Done. Other Macs can no longer send events to this one. | Done. Remote Apple Events is off. | 55 → 33 | 1.50 exempt |
| 033 | explanation | Remote Apple Events lets another Mac send this one the messages AppleScript uses to drive apps, over the network. With it on, anyone who can log in to this Mac from another computer can tell its apps what to do. It is off by default: macOS ships the service disabled, and when the Sharing list does not mention it at all, this check reads that as off. | Remote Apple Events lets another Mac send this one the messages AppleScript uses to drive apps, over the network. With it on, anyone who can log in from another computer can tell its apps what to do. | 351 → 199 | 1.46 exempt |
| 033 | fix.summary | Turn off Remote Application Scripting in the Sharing settings. | Turn off Remote Apple Events in the Sharing settings. | 62 → 53 | 1.56 ("Remote Application Scripting" scores 1.86 and is not a label) |
| 033 | fix.verify | Sharing shows Remote Application Scripting off, and the check-up no longer reports port 3031. | Sharing shows Remote Application Scripting off. | 93 → 47 | 2.00 exempt |
| 033 | fix.reversible | You can turn it back on in System Settings > General > Sharing > Remote Application Scripting. | You can switch it on again in System Settings > General > Sharing. | 94 → 66 | 1.55 exempt |
| 034 | explanation | Internet Sharing turns this Mac into a router: it hands its internet connection to other devices over Wi-Fi, Ethernet or Bluetooth. Every device that joins sits on a network this Mac runs, one hop from its files and services, and the Wi-Fi it creates is visible to anyone nearby. Few people need it on at home, and it is easy to leave on by mistake. | Internet Sharing turns this Mac into a router for other devices over Wi-Fi, Ethernet or Bluetooth. Every device that joins sits one hop from this Mac's files, and the Wi-Fi it creates is visible to anyone nearby. | 349 → 212 | 1.62 exempt |
| 034 | fix.verify | Sharing shows Internet Sharing off. Run the check-up again; this check passes. | Sharing shows Internet Sharing off and the check-up passes. | 78 → 59 | 1.67 exempt |
| 034 | fix.reversible | You can turn it back on in System Settings > General > Sharing > Internet Sharing. | You can switch it on again in System Settings > General > Sharing. | 82 → 66 | 1.55 exempt |
| 035 | guided.done | Done. Have a look at the app, and get help if you don't know it. | Done. Get help if you don't know the app. | 64 → 41 | 1.00 exempt |
| 035 | explanation | When you download an app, macOS marks it and checks its signature the first time it opens. Those checks, Gatekeeper and notarisation, are what stop known bad software. An app in your Applications folder with no signature and no mark was never checked, which is how a program slips in by another route: a copied folder, an installer script, or a file put there by something that was already running. Apps whose signature breaks in place, and apps a developer signed only for themselves, are listed for information and do not fail this check. | macOS checks a downloaded app the first time it opens. An app in your Applications folder with no signature was never checked. That is how bad software gets in by another route. | 540 → 177 | 1.47 exempt; second named three-sentence exception (the doc's merge of the first two is 124 characters) |
| 035 | fix.summary | Look at the app named and ask someone you trust before opening it again. | Look at the app named and ask someone you trust before opening it. | 72 → 66 | 1.38 |
| 036 | guided.done | Done. Get help if this comes back after you log in again. | Done. Get help if it comes back after you log in. | 57 → 49 | 1.18 exempt |
| 036 | explanation | macOS keeps a few old switches that make it load extra code into every app you start or run a script at every login: an environment variable that inserts a library into each program, a login or logout hook, and a system file launchd stopped reading years ago. None of them is set on a normal Mac. Malware uses them to hide inside other apps and to come back after a restart. This check reads the running session and those files; a launch item that sets the variable again at login is listed by the background programs check, not here. | macOS keeps a few old switches that load extra code into every app or run a script at each login. None is set on a normal Mac; bad software uses them to hide and to come back after a restart. | 534 → 191 | 1.30 exempt |
| 036 | fix.steps[3] | Logging out and back in clears the inserted library for the session. If it comes back, something on the Mac sets it again at login, and that is the thing to find. | Log out and back in to clear it for now. If it comes back, something sets it again at login; find that. | 162 → 103 | 1.23 exempt |
| 036 | fix.verify | After logging out and back in, run the check-up again; this check passes and stays passed. | After you log out and back in, the check-up passes and stays passed. | 90 → 68 | 1.31 exempt |
| catalogue | `MACOS_CATALOG_VERSION` | 0.3.1 | 0.3.2 | | pins moved in catalog.test.ts, evaluate.test.ts and its snapshot, docs/RULES.md header; fixtures regenerated |
| docs | SECURITY-MODEL.md:171 | over 600 characters | over 300 characters | | matches `CHECKUP_LIMITS.maxSummaryChars` |

### Strings, labels.ts and screens

Counter as above; the 120 cap and the never-words are the assertions in labels.test.ts, the 1.6 score is for information (the counter does not apply to these bodies).

| file | key | before | after | characters | counter |
|---|---|---|---|---|---|
| labels.ts | `SOCKET_TABLE_COPY` body | This copy of Talos Labs is not signed, so macOS hides the list of network services from it. There is no permission to grant. Signed releases do not have this limit. | This build is not signed, so macOS hides the network list from it. Signed releases do not have this limit. | 164 → 106 | 1.40 |
| labels.ts | `PERMISSION_COPY.full_disk_access` body | Talos Labs needs Full Disk Access to read browser extension folders. Open Privacy & Security, find Full Disk Access, and switch on Talos Labs. Then run the check-up again. | Talos Labs needs Full Disk Access to read browser add-ons. Switch it on in the list, then check again. | 171 → 102 | 1.26 (1.24 stripped) |
| labels.ts | `PERMISSION_COPY.automation` body | Talos Labs needs permission to ask System Events for your login items. Open Privacy & Security, choose Automation, and allow Talos Labs to control System Events. Then run the check-up again. | Talos Labs needs to ask System Events for your login items. Allow it, then check again. | 190 → 87 | 1.44 (1.43 stripped) |
| labels.ts | `AI_UNAVAILABLE_COPY.model_not_ready` | Apple Intelligence is still downloading its model. This finishes on its own; keep the Mac on Wi-Fi and plugged in. | Apple Intelligence is still loading. Keep the Mac plugged in and on Wi-Fi. | 114 → 74 | 1.54 (1.27 stripped) |
| labels.ts | `YOUR_AI.sentence` | Talos Labs sends your AI a short summary of the check-up: which things passed or failed, and how you use your Mac. Never file names, paths, passwords or your computer's name. | Your AI gets a short summary of what passed and what failed. Never file names, passwords or your Mac's name. | 174 → 108 | 1.40 |
| labels.ts | `PRIVACY_SENTENCE_REMOTE` | Your check-up and your fixes never leave this Mac. With ChatGPT or Claude connected, Talos Labs sends them a short summary of the results and nothing else. | Your check-up never leaves this Mac. A connected AI gets a short summary and nothing else. | 155 → 90 | 1.50 |
| labels.ts | `GRADE_SUMMARY.fair` (never-word "protected", not on the doc's list) | Your Mac is mostly protected. | Your Mac is in fair shape. | 29 → 26 | 1.00 |
| Settings.tsx | `PAID_LINE` | A licence adds every fix, Check again and the menu bar watch, which starts when you paste a key. | A licence adds every fix, Check again and the menu bar watch. | 96 → 61 | 1.42 |
| Welcome.tsx | `WELCOME_LEAD` (:7, banned word CIS) | Talos Labs reads your Mac's security settings, compares them with the CIS benchmark, and shows you what to fix. It changes a setting only when you ask it to, and tells you first. | Talos Labs reads your Mac's security settings and shows you what to fix. It changes a setting only when you ask. | 178 → 112 | 1.38 (1.37 stripped) |
| FindingDetail.tsx | `EXPLANATION_LEAD.unknown` (:43) | This check could not run, so nothing below has been confirmed on this Mac. It describes what the check looks for. | This check could not run. The text below says what it looks for. | 113 → 64 | 1.08 |
| FindingDetail.tsx | `LOCKED_FIX_BODY` (was inline at :192) | The three most valuable fixes are free. A licence unlocks every fix, Check again and the menu bar watch. | Three fixes are free. A licence unlocks every fix, Check again and the menu bar watch. | 104 → 86 | 1.44 |
| FindingDetail.tsx | `LOCKED_RECHECK_NOTE` (was inline at :320) | Checking a single item again is part of the full version. You can always rescan from the Overview. | Checking one item again is in the full version. You can rescan from the Overview. | 98 → 81 | 1.47 |
| Overview.tsx | `NO_SCORE_BODY` (was inline at :201) | Every area was out of reach, so there is no score yet. Grant any permissions listed below, then run the check-up again. | Nothing could be checked, so there is no score yet. Grant the permissions below, then check again. | 119 → 98 | 1.35 |
| Overview.tsx | `INCOMPLETE_SCORE_NOTE` (:47) | Some areas could not be checked. They are not counted, so the real score may be lower than this. | Some areas could not be checked, so the real score may be lower. | 96 → 64 | 1.23 |

Also in this pass: `apps/desktop/src/components/fix-copy.ts:80` (the hardcoded 032 done line, equal to the rule's new `guided.done`), `packages/core/test/helpers.ts` (`syllablesPerWord`, `stripProductLabels`, `sentencesOf` shared by both core tests), `PRODUCT_LABELS` exported from `@talos/core`, the rule tests under `packages/core/test/rules` (022, 027, 028, 029, 031, 032, 033, 034, 036) re-pinned with their strings, `docs/archive/DESIGN-V03.md` section 6, `docs/RULES.md` (header 0.3.2, rows), `docs/DEVELOPMENT.md` "Guided strings" (the caps as now tested).

### Re-pins in `qa/harness.ts` (owner of the harness)

| Line | Old text | New text |
|---|---|---|
| :356 | The three most valuable fixes are free. A licence unlocks every fix, Check again and the menu bar watch. | Three fixes are free. A licence unlocks every fix, Check again and the menu bar watch. (or import `LOCKED_FIX_BODY` from `screens/FindingDetail`) |
| :738 `SETTINGS_PAID_LINE` (used at :2326, `walkWatch`) | A licence adds every fix, Check again and the menu bar watch, which starts when you paste a key. | A licence adds every fix, Check again and the menu bar watch. (or import `PAID_LINE` from `screens/Settings`) |
| :1600 (`walkAi`) | Talos Labs sends your AI a short summary of the check-up: which things passed or failed, and how you use your Mac. Never file names, paths, passwords or your computer's name. | Your AI gets a short summary of what passed and what failed. Never file names, passwords or your Mac's name. (or import `YOUR_AI.sentence` from `app/labels`) |

After those three, re-run `cd apps/desktop && pnpm exec tsx qa/snap.ts --port 1434 --out qa/screenshots/iter5-a9` (every walk) against a preview of `/tmp/talos-demo-dist-a9`; the expert walk stopped at visit 14 of 55, so 42 expert shots and every other walk are still owed.

### Left open

- implementation, `apps/desktop/src/guided/copy.test.ts`: import `PRODUCT_LABELS` from `@talos/core` and strip it before every 1.6 assertion (the body/lead/sub walk, the perString list, `PAYWALL.body`, `WELCOME.body`, the END lines). The export is live.
- implementation, `apps/desktop/src/guided/screens/PermissionStep.tsx:21`: a dev build draws `PERMISSION.where` and then `DEV_BUILD_FDA_COPY`; draw `DEV_BUILD_FDA_COPY` in place of `PERMISSION.where` when `bundled` is false.
- implementation, `guided/copy.ts:127` `CONNECT.body` still says "your computer's name" (section 4 lists its replacement under implementation).
- `apps/desktop/src/components/PermissionCard.tsx:10` (not in either list): the `full_disk_access` body is 126 characters, over the 120 cap, and labels.test.ts does not walk it. Scored cut: "Talos Labs needs Full Disk Access to read your browser add-ons. Nothing else is read." (84, 1.32).
- `docs/design/DESIGN-THREATS-V2.md:167-170` shows the old done lines for 033, 035 and 036; `docs/archive/DESIGN-V03.md:190` (the section 1 screen quote) shows the old 001 where line; `docs/design/DESIGN-WATCH.md:19` quotes the old `PAID_LINE`; `docs/archive/DESIGN-V02.md:66` quotes the old Welcome lead (historical, may stay).
- `docs/RULES.md` row 031's fix column still describes the per-tool recipe (aws, npm, docker, gh) that section 1 dropped from the steps.
- `docs/TASKS.md` row 30 (shared file): the state cell should add "P9 implementation half integrated 2026-10-18 (this report); harness re-pins and implementation's copy.test.ts strip owed".
- `qa/screenshots/iter5-a9` is git-ignored; 52 files, keep as the record or delete.

### Review fixes

Second pass on 2026-10-18 after the review of e1640d0, every string re-scored with the counter copied from `packages/core/test/helpers.ts` and `PRODUCT_LABELS` stripped. `labels.ts` `YOUR_AI.sentence` now says the profile answers go too: "Your AI gets a short summary of the results and how you use your Mac. Never file names, passwords or your Mac's name." (117, sentences 69 and 47, 1.30). `PRIVACY_SENTENCE_REMOTE`: "Your files never leave this Mac. A connected AI gets a short summary and nothing else." (86, 1.44). `PermissionCard.tsx` `full_disk_access.body`: "Talos Labs needs Full Disk Access to read your browser add-ons. Nothing else is read." (85, 1.33); `PERMISSION_CARD_COPY` is now in `SCREEN_CONSTANTS` of `labels.test.ts`. Catalogue: 018 step 1 "Find the program by its name or port. Quit or remove it; for port 445, switch File Sharing off." (95, 1.22) and where "Turn on \"Block all incoming connections\" under Options, or quit the program in Details." (87, 1.57, exempt); 035 explanation second sentence "An app in your Applications folder with no signature and no download mark was never checked." (whole 198, 1.44, three sentences under the 035 exception); 033 done "Done. Other Macs can't drive your apps." (39, 1.14) and step "In Sharing, switch off Remote Application Scripting; that row is Remote Apple Events." (85, 1.69, steps exempt), summary kept; 007 confirmTitle "Let your Mac fetch updates on its own?" (38, 1.25); 028 summary "Let the extension run only on some sites, or only when you click it." (68, 1.36); 032 title "AirDrop is off or for contacts only" (35, 1.33 stripped), unknown headline "Couldn't check whether AirDrop is off or for contacts only" (58, 1.33); 006 summary "Run Software Update so macOS gets its malware checker back." (59, 1.50). No evaluate, evidence, command or apply field moved; catalogue version stays 0.3.2. Pins moved in `packages/core/test/engine/evaluate.test.ts:163`, `packages/core/test/rules/tl-mac-028.test.ts:67`, `apps/desktop/src/app/labels.test.ts`; the evaluate snapshot updated with `vitest -u`; fixtures re-emitted (`watch-cases.json` carries the new 032 title 14 times, `chat-instructions.txt` and `watch-instructions.txt` once each). Docs: `docs/RULES.md` rows 018 and 032, `docs/archive/DESIGN-V03.md` row 018 and the section 1 quote at :190, `docs/design/DESIGN-THREATS-V2.md` rows 032 to 036 (verb and done for 032 and 034, done for 033, 035 and 036, the 033 step), `docs/TASKS.md` row 30. Still open, other owners: the three `qa/harness.ts` pins (:356 `LOCKED_FIX_BODY`, :738 `PAID_LINE`, the Your AI wait now reads the new `YOUR_AI.sentence`), the GuidedShell strip refactor, red at HEAD e1640d0 but green in the working tree at the time of this run (`pnpm -r typecheck` Done for both packages, desktop 133 files / 1549 tests, core 90 / 996, `cargo test` 524 passed, 11 ignored), and the `PRODUCT_LABELS` strip in `apps/desktop/src/guided/copy.test.ts`.

## Iteration 5 part 2: marks, the whats_next defect and the chat one-offs (implementation, marks lane)

Date 2026-10-18. Scope: docs/archive/DESIGN-ITERATION-5.md section 6 (B's half), the maintainer's live-build report of 13:00 ("What's next?" after a partial batch brought the same batch card back), and the lane B rows of docs/archive/notes/visual-review-422795e.md that part 1 did not close. Built against the working tree with the navigation lane's sidebar already in it. No git command was run.

### The hidden provider mark (P5-B)

- `GuidedModelBlock` and `ChatModel` render `<span class="visually-hidden">{MODEL_MARK_NAMES[provider]}</span>` as the block's first child; `data-provider` stays for the harness. `GuidedModelBlock.test.tsx` pins the span per provider (Apple Intelligence, ChatGPT, Claude, a local model) and that the text is still text nodes with no control; `ChatModel.test.tsx` pins the span first and the Writing and still-waiting lines after it.
- `CONNECT.disclaimer` in guided/copy.ts: "No key to paste: it runs on the AI you pick, and I don't check what it writes." Under the banned-word test, in the 1.6 bodies list (1.33), and a new copy.test assertion that no exported string of copy.ts says "Not verified" or "Written by". The Connect screen draws it as `p.guided-meta.guided-connect-note` after the radiogroup and before the primary (12 px above it in ai-guided.css: the first shot showed it touching the last row's hairline); `ConnectScreen.test.tsx` pins the text, no control inside, the order, and that the screen keeps one primary and one link. Measured at 900x600 on the static build: the note at y 363 to 381, "Not now" ending at 500, above the fold.
- chat.css: `.chat-app[data-label="round"] .guided-model-badge` deleted, the model-voice comment reworded. `ai-guided.css .guided-explain-badge` stays until implementation's DetailsDisclosure edit (its two harness asserts at the fishy Details read it).
- Harness: `assertNoBadge` is `assertModelMark` (no `.chat-badge`, `.ai-card-foot` or `.guided-model-badge`, no "Not verified." in the body, and every `div.guided-model` holds a `span.visually-hidden` whose text is one of the four names; a literal list in the harness, pinned against `MODEL_MARK_NAMES` by GuidedModelBlock.test), ten call sites renamed; `guided-connect` asserts the note's text, placement and that "Not now" is above the 600 px fold; the assertChatScreen comment says mark. qa/README.md follows.
- Docs: SECURITY-MODEL.md :122 (partials under the 2 px rule with the provider's name as hidden text), :178 (the card carries the name as an accessible text node and the rule; no markdown, HTML, links or copy button), :230 ("marked card"); DESIGN-AI.md :219; DESIGN-AI-PRESENCE.md :32 and section 5 (the badges paragraphs replaced by `MODEL_MARK_NAMES`); DESIGN-AGENT.md :290 (the bare quote marker).
- Left to implementation by agreement: `AI_BADGES` and `AI_BADGES_SHORT` and their readers (copy.test.ts, FishyFlow.test.tsx, DetailsDisclosure.tsx, WatchWindow.tsx), `watch.css:79-84`, `YOUR_AI.disclaimer`, README.md :133, SECURITY-MODEL.md :183. The chat round's `p.guided-model-line` (the judge's grey reason line) has neither the rule nor a name; the spec's watch-line clause covers the watch window only, so it is noted here, not changed.

### The whats_next defect, traced and fixed

Trace: `readBatchOutcome` (runBatch.ts) returns the failed and excluded ids as `route`; `settle()` (chat-bridge.ts) calls `routeFailed`, which appends a show step for a rule with a pane and adds only pane-less rules to `leftAlone`. `stepDone` then tested every batch id against fixed, leftAlone, accepted, snoozed and passing; a routed id with a pane matched none, so `bridge.undone()` kept the batch first and `whats_next`, `what_first`, `fixWhatYouCan` and the opening's first-card rule all seeded it again. Reproduced first in `src/guided/useGuided.chat.test.ts` ("a partial batch in the chat": the licensed dev-machine batch 002, 032, 003, 011 with the demo's partial outcome; before the fix `undone()` held `batch`), then fixed: `stepDone` counts a batch id done when the chat plan already holds a show step for it (`routedToShow`). The batch step keeps its ids, so the walk's "N of M" and the write-up do not jump; the whole-batch failure path is unchanged. The test also pins the rows `[ok, failed, ok, failed]`, "2 of 4 fixed.", nothing in flight on the scan machine after settle, `show:TL-MAC-032` undone, `nextUndone()` not the batch, and a second settle a no-op.

Timing guard (controller.ts): `settledSteps()` leaves out `bridge.active` (a step still rechecking) at the offering sites, `nextStep`, `show_list`, `fixWhatYouCan`, `urgentStep`; `atEnd()` stays on the unfiltered list, and "What's next?" with nothing settled to offer and a step still active does nothing rather than ending the chat. The guard is not inside `endIfDone`: `controller.settled` runs in the effect right after `bridge.settle()`, where `bridge.active` is still the stale batch, so an early return there would have swallowed the end message. `useChat.test.tsx` pins: after a partial batch "What's next?" offers a card whose ids contain none of the batch's, "Fix what you can" seeds no second batch, "Where do I start?" never the batch, a resumed opening on the same plan does not bring it back, and a "What's next?" while the last undone step is active neither re-offers it nor ends the chat (the same tap ends it once settled; that test fails on the old controller). `chips.test.ts` pins the new list context.

Harness: `chat-whats-next-after-batch` (`C_LICENSED&fix_delay=0&batch=partial`, "Fix what you can", "Fix these for me", "N of M fixed.", "What's next?": the newest card is not `[data-kind="batch"]`, its headline does not start "I can fix", one batch card on the page with its rows, no end message) after `chat-activity-failed`, which now also asserts no `.chat-activity-row[data-state="running"]` after the settle. On the static demo the "Checking it worked" row ends on the settle in every run (the activity rows read the machine's done phase before the card resolves); the maintainer's still-working row was not reproduced in the demo and may be the live recheck's timing on a real section read. Measured: after "What's next?" the newest card is `fix` "A shared folder has no password".

### The visual-review one-offs (lane B)

| Finding | Change | Pin |
|---|---|---|
| chat-end: "One of these is urgent." on a one-item plan | `PLAN.urgentOne` "This one is urgent."; the app message's `urgent` field carries the line text (null when nothing is critical); PlanScreen does the same | state.test.ts, measured on the opening (`hardened&fail=001`): "This one is urgent." |
| chat-whatif, chat-whatif-critical: the why read as what leaving it does and the card repeated it | the what-if body is the cost line (and the critical line); the why is the card's | useChat.test.tsx, harness chat-whatif (one line) and chat-whatif-critical (two) |
| guided-plan-list: "Show me the list" while the list is open | `PLAN.hideList` "Hide the list" when `listOpen` | measured on the plan screen |
| chat-show-card: the locked count twice, before the rows | the list answer has label `list`, the count lands after the rows as a second app message in the same exchange, and only when no notice already says it (the opening's does); the list context offers What's next? and Check again, not the list chip | chips.test.ts, useChat.test.tsx, harness chat-show-card (once, no list chip) |
| chat-lock-card, chat-do-them-all-*: rows with a circle and no word | a card's list rows use icon `none` and the slot is hidden in cards; the walk's live row carries "Waiting for you" while idle and "working" once started, pending rows a chevron and no dot | walk.test.ts, harness chat-do-them-all-reduced (idle) and chat-do-them-all-list (started), chat-lock-card |
| chat-activity-done, chat-lock-card, chat-do-them-all-reduced: the empty block | measured with qa/scratch/marks-95/measure.ts (git-ignored): `.guided-list { margin: 20px 0 29px }` from guided.css was the block (list to primary 45 px, list to card edge 50 px); inside `.chat-app` and `.chat-card` the margin is now `12px 0 0` (16 and 21 px after) | `assertCardGaps` on the three shots |
| chat-lock-card: the transcript cut under the strip | `.guided:has(.guided-chat)` has no top padding, `.guided-chat` is `calc(100vh - 52px)`, and the 72 px (24 px under 700 px tall) is `.chat`'s own padding-top, so the log scrolls under the strip; measured at the top of the log: `.chat` top 52, first exchange top 124 | harness chat-lock-card (instant scroll to the top, first exchange inside the box) |
| chat-activity-failed: the lone "Public" | `CHAT.folder` "The folder: {name}" | ChatCard.test.tsx |
| chat-writeup: ragged indent, "At risk" mid-sentence, the 40 px gap | each line a `span.chat-writeup-line` (block; the two-space items hang with `text-indent: -1.2em`), the copied text unchanged; `ACTIVITY.writeUp.score` "Score {n} out of 100. {grade}."; the pre 12 px under the body, the actions 14 px under the pre | ChatCard.test.tsx; measured 14 px |
| chat-end-brief: the result text 4 px off the labels | `.chat-result` gap 12 px, the activity rows' slot | measured on chat-lock-card ("Done. The firewall is on." under the labels) |
| guided-batch-partial, chat-activity-failed: mixed punctuation | the failed row's text ends with a full stop (runBatch.ts) | useGuided.chat.test.ts rows; no re-pin was needed in useGuided.steps.test.ts |
| chat-details-round-trip: "Explain this" with no disclosure mark | a chevron in the summary that turns when open | ChatCard.test.tsx still reads the summary's text |
| chat-limit-notice | `.chat-composer-state` draws no border; the state line gained the field's inner padding (11px 12px) and corner (`--radius-sm`) so its focus ring hugs the column like the field's | |
| guided-strip-step-by-step: the reading line 8 px above the headline | not changed: the rule is `src/daily/daily.css` (implementation's) | |

### Checks

| Command | Result |
|---|---|
| `pnpm exec tsc --noEmit` and `tsc -p qa/tsconfig.json` | 0 errors on this lane's files at every step; the three errors seen mid-way (GuidedShell.test.tsx, Toolbar.test.ts, ChatScreen.tsx) were the navigation lane's in-flight edits and were gone by the next run. |
| `pnpm exec vitest run` (apps/desktop) | 133 files, 1549 tests, green after P5-B and the whats_next fix; the chat and guided files re-run green after the one-offs (27 files, 362 tests). |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95-marks`, `vite preview --port 1531` | Built three times (after the marks, after the one-offs, after the Connect note margin); the preview binds `[::1]` only, so scripts use `localhost`. |
| `qa/scratch/marks-95/measure.ts` | The gaps above, the what-if body, the one-item urgent line, the list order and chips, the plan link, the Connect note at 900x600. |
| `pnpm exec tsx qa/snap.ts --port 1531 --out qa/screenshots/marks-95 --only chat` | See "Walks" below. |

### Walks

| Walk | Result |
|---|---|
| `qa/snap.ts --port 1531 --out qa/screenshots/marks-95 --only chat` (the build before the last three CSS tweaks: the card rows' hidden slot, the walk row's chevron at the right edge, the composer state line's padding) | Exit 0, 325 screenshots; `chat-whats-next-after-batch`, `chat-activity-failed`, `chat-lock-card`, `chat-show-card`, `chat-whatif`, `chat-whatif-critical`, `chat-do-them-all-reduced` and `chat-activity-done` all passed their new asserts. |
| `qa/snap.ts --port 1531 --out qa/screenshots/marks-95-final --only chat` (the final build) | Exit 0, 325 screenshots. |
| `qa/snap.ts --port 1531 --out qa/screenshots/marks-95-final --only guided` (the final build) | Exit 0, 249 screenshots; `guided-connect` passed the note and fold asserts, `guided-plan-list` and `guided-batch-partial` passed as pinned. The expert, ai, watch, accept and daily walks, axe, webkit and motion were not run by this lane; the navigation lane's re-baseline covers the whole walk. |

`qa/screenshots/marks-95`, `qa/screenshots/marks-95-final` and `qa/scratch/marks-95` are git-ignored; keep as the record or delete. The preview on port 1531 was stopped at the end.

## Iteration 5 part 2: the sidebar and Back (P2 and section 5, 2026-10-18)

implementation's navigation lane, DESIGN-ITERATION-5.md section 7 with section 5's grid, built against the working tree and run on a static demo build (`VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1530`). What changed: one `Sidebar` in both shells (Check-up, Chat when offered, Overview, All checks; Settings and the licence pill at the foot, the pill only when licensed and in the neutral colour), drawn by `GuidedShell` from the new `GuidedNavContext` (`{ items, current, dimmed, homeLabel, onSelect }`, provided once by `App.tsx`, null before onboarding so the welcome keeps the strip only as `.shell-bare`) and by the expert shell directly; the strip in both shells is brand, "‹ Back" (`button.toolbar-back`, visible text "Back", `aria-label` "Back to {label}" from `BACK_LABELS`, drawn only when `router.canGoBack`; the guided route reads as "Chat" while the chat phase is on, else "Check-up") and the title; every right-hand strip link and mode link is gone (the expert `.top-actions` with "‹ Check-up" and "Settings", the guided strip's "Details" and "Settings", the chat's "Step by step", the walk's "Chat", the coverage and week "Back" links, the finding page head's "‹ Findings"); the Findings head reads "All checks", the Overview's "See in Findings" button "See all checks" and the empty list "Run a check-up to see all checks."; `app/router.ts` gains `canGoBack`, `previous`, `root(route)` and the same-`routeKey` no-op (`routeKey` moved out of App.tsx); a sidebar row calls `router.root` and the Check-up row `guided.chat.stepByStep()`; `.shell-body` in base.css is the one sidebar-and-content grid for both shells, so the guided column centres right of the 220 px sidebar; a finding keeps the page head's 24 px top (`.shell-expert .screen.detail`). `Toolbar`'s `back` prop went; `GuidedShell`'s `strip` prop went (CoverageScreen.tsx:174 and WeekScreen.tsx:30 lost the one-liner, by agreement).

Tests: `pnpm --filter @talos/desktop typecheck` exits 0; `pnpm exec vitest run` 133 files, 1550 tests, green. Re-pinned or added: router.test.ts (six cases: root collapses the stack, same-key navigate is a no-op, canGoBack, previous, a finding from two origins, connect from the chat left by Not now), App.test.ts (Back `aria-label` "Back to Overview" from the Overview, the focus rules, the "All checks" button and heading, a root-tap case, the two guided-shell sites that pinned no sidebar now pin it with "Back to Overview"), GuidedShell.test.tsx (the sidebar from the context, no strip link, dimmed and inert, Back only with canGoBack named "Back to Overview", "Back to Chat" on the guided route with the chat home), Sidebar.test.ts (five rows with Chat and four without, the pill only when licensed and never `pill-accent`, `NAV_LABELS.findings` is "All checks"), Toolbar.test.ts, shell.test.ts, CoverageScreen.test.tsx (Back to Settings through a fake router), liveRegions.test.tsx (no link, no Back on the chat root), WeekScreen.test.tsx:60 (A's file, the one-line re-pin through `canGoBack: true, previous: overview`, carried by the WeekScreen.tsx:30 agreement), screens.test.ts:582-584 ("See all checks"), and the fake routers in app/testing.ts, scan/useAiConnect.test.ts and guided/fishy/useFishy.test.ts (A's file; three members added so the `Router` interface compiles).

Harness: `nav()` maps "Findings" to "All checks" through `NAV_LABEL_FOR` (the 23 `nav(page, "Findings")` sites stay), `back()` clicks `header.title-strip button.toolbar-back`, every `heading(page, "Findings")` reads "All checks", every `.guided-strip-link` site became a row tap or a Back assert, `assertWide` wants `220 + (width − 220 − 560) / 2` beside a sidebar and `(width − 560) / 2` on the bare welcome, `assertWideExpert` skips the page-head check on a finding, `assertCoverage` takes the expected Back label per shot (the unlicensed one reads "Back to Check-up", reached over the guided home), and `snap.ts` and `axe.ts` restore the small app size before `reach()` after a fixed-size watch-window shot (the next shot's fold checks ran at 320 px before; with the sidebar that put the act-now primary at y 989). New shots: `welcome-no-sidebar`, `finding-back-from-overview`, `finding-back-from-chat` (`C&chat_reply=cannot`, the Details card's primary), `guided-sidebar-900` (sets its own viewport so axe measures the same window). Runs on the static build, all exit 0: expert 265 shots, guided 249 (walkDaily included), chat 325, watch 193, accept 40, ai 164; axe guided, expert and chat 0 violations; WebKit pass 2 shots; motion smoke every moment measured on the second run (the first run read the Overview ring at 34 on its first frame once, `motion-ring-fill`; not reproduced). About 230 of the 262 app-size shots re-baseline: every guided, chat, connect, fishy, coverage and week shot gains the sidebar, every expert shot loses the top-right links, every finding loses its page head. Read at 1512x900, 1100x760 and 900x600 in light and dark: the plan, a step, the chat, a finding from the Overview and from the chat with Back, Settings, the week, coverage, All checks and the pre-onboarding welcome.

Carried from A's open set so the walks could run: the `LOCKED_FIX_BODY` pin in the expert walk ("Three fixes are free. ..."); the `SETTINGS_PAID_LINE` pin was re-pinned by A while this pass ran. Not done here, other owners: `finding-back-from-chat` lands on a passing finding because the demo's `cannot` reply names TL-MAC-005, whose chat card still reads "A built-in safety guard is off" (cards.ts uses the guided headline whatever the status; A's demo-explainer); `DAILY.back` and `COVERAGE.back` are no longer read by any screen (copy.ts, copy.test.ts pins them).

## Iteration 5 part 2: integration of the two implementation lanes (2026-10-18)

The navigation lane (P2, section 5) and the marks lane (P5-B, the whats_next defect, the lane B one-offs) were reconciled on one tree and run together on a static demo build (`VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-int`, `vite preview --port 1532`). Both lanes' regions were present in every shared file (harness.ts: `NAV_LABEL_FOR`, `assertModelMark`, `assertCardGaps`, the four nav shots and `chat-whats-next-after-batch`; guided.css and base.css: `.shell-body` and the chat's `.guided-list` margin; README, DESIGN-CHAT, DESIGN-V03, TASKS rows 31 to 33); nothing was overwritten. P1 (the `--text-code` token, `.code-block`, the DESIGN-MINERAL row) was already in the tree from implementation's commits. implementation committed 07882f6, 4933387 and a8c977b while this ran; its remaining uncommitted set (`src-tauri/src/fix/admin*.rs`, `tests_admin.rs`, `packages/core/fixtures/chat-instructions.txt`) is reported here, not touched. Two A-owned test files carry edits from this lane: `daily/WeekScreen.test.tsx:46,60` (the fake router gains `canGoBack`/`previous`, the Back selector moves to `header.guided-strip button.toolbar-back`) and `screens/screens.test.ts:564-584` ("See all checks", which repairs A's own stale pin after 4ea4110 rather than following a B literal edit); both go by path with the P2 set. The lanes wrote the TASKS.md rows 31 to 33 state cells at package end per DESIGN-ITERATION-5 section 10, ahead of the final-check agent the brief named.

Checks: `pnpm -r typecheck` exit 0 (core, desktop, qa); `pnpm -r test` green (core, then desktop 133 files, 1550 tests); the whole walk on the first pass 1236 shots, exit 0; `qa/axe.ts` on every screen 32 violations, all `page-has-heading-one` (moderate) on the 32 watch-window shots (`watch.html`, no h1 by design, implementation's side), none on an app screen, so the sidebar is the one `nav`, the strip the one banner and `main` the one main everywhere.

Read on the build at 900x600 and 1512x900 (light, and dark at 1512): the welcome keeps the strip only; the plan, a step, the chat, the Overview, All checks, Settings, coverage and the week draw one sidebar with the current row lit; the column sits at x 280 at 900 and 586 at 1512; a finding opened from the Overview reads "Back to Overview" and Back returns focus to the card's title, one opened from a chat card reads "Back to Chat" and the transcript survives; the Check-up row from the chat lands on the step in progress (1 of 5), the Chat row on the chat. A finding carries a second `header` (`.detail-head`, inside `main`, FindingDetail.tsx, never-edit), which is not a banner landmark and axe does not count it. The polish items read as the marks lane pinned them: the next card after a partial batch is the shared folder, the one-item plan says "This one is urgent.", the what-if body is the cost line, "Hide the list" once open, the lock and do-them-all rows carry no circle, "The folder: Public", the write-up hangs its items.

Fixed here, three small edits:

- `styles/chat.css`: `.guided:has(.guided-chat)` had `padding-top: 0` and kept the 40 px bottom padding under a box that is already `100vh - 52px`, so the content column scrolled by 40 px on the chat (`.content` 588 against 548 at 900x600, measured): now `padding: 0`, and the column no longer scrolls.
- `qa/harness.ts` `captureWholeScreen`: the viewport grew once to the document's height; the guided top padding steps from 42 to 72 px past 700 px tall, so the grown document was 30 px taller than the window and the licence pill at the sidebar's foot was cut on every licensed tall shot (coverage, the week, the chat). It now grows until the document fits, at most three passes. That left the chat captures at 600 and 760 exactly, which uncovered two chat asserts that had only ever run at a 640 px viewport (where `assertChatScreen` skips the fold check): `chat-lock-card` asserted the fold after its own instant scroll to the top of the log (the primary at y 1106), and `chat-investigate-apple` after `showModelLine()` had scrolled the card down (y 558 to 602). The lock card scrolls back to the foot before the assert and the shot; the investigate shot asserts first, then scrolls. Neither was a layout change: the primaries sit at y 310 and 363 as the cards land.
- `qa/README.md`: the capture sentence and the lock-card row follow.

Walks on the final tree: the whole walk again, 1236 shots, exit 0 (`qa/screenshots/nav`, git-ignored); the chat walk alone on the way there, 325 shots, exit 0. WebKit (`qa/webkit.ts`, two shots) and the motion smoke (`qa/motion.ts`, 31 moments, none skipped) exit 0 on the final tree (review run, port 1533, stopped afterwards). Scratch probes under `qa/scratch/int-95` (git-ignored). No git command changed state; the preview on 1532 was stopped at the end.

## Iteration 5 part 2: navigation, marks and polish (final check, 2026-10-18)

The final-check pass over the two implementation lanes (the sidebar and Back, the marks and polish) plus two small edits made here. Both lanes' own sections above ("the sidebar and Back", "marks, the whats_next defect and the chat one-offs", "integration of the two implementation lanes") hold the as-built detail; this section records the last tree.

Edits made in this pass:

- `apps/desktop/src/App.tsx` `onWatchOpen`: a `week` case beside `coverage`. `watch:open` with screen `week` pushes `{ name: "week", returnTo: router.route }` when the week is not already on screen (a detour pushes, a sidebar row roots); a second open on the week is a no-op. `WatchOpenScreen` already carries `"week"` in `packages/core/src/ports/watch-port.ts:352`. App.test.ts: one case (the week opens with Back named "Back to Overview", a second open adds no second heading, one Back lands on the Overview).
- `apps/desktop/src/guided/copy.ts` `CONNECT.body`: section 4's cut, "It explains what I find from a short summary, never your files, passwords or your Mac's name." (93 characters, 1.35; was 147 with "your computer's name"). copy.test.ts pins the sentence and scores it in the bodies list. No harness string asserted the old body.
- `docs/design/DESIGN-CHAT-UI.md`: two stale "as built" clauses (:319 the strip links through `useGuidedStrip`; :343 "three `.guided-strip-link`" and "every `.guided-model` has a `.chat-badge`") now say the strip holds no link and the block holds the hidden mark. The other docs lines section 7 names were already done by the navigation lane (DESIGN-V03 :22, :262, :275, :277; DESIGN-CHAT :13, :16, :81, :83; DESIGN-DAILY :32, :137; DESIGN-THREATS-V2 section 4; README :9).

Section 7 as built: as the navigation lane's section says, with one deviation carried from the review fixes, the strip's Back draws the kit chevron (`Icon ICONS.chevronLeft`, 16 px) with the visible word "Back" rather than the typographic "‹". P5-B as built: as the marks lane's section says; `AI_BADGES` and `AI_BADGES_SHORT` stay in labels.ts for implementation. The polish items closed in the marks lane (its table above, the review's lane B rows chat-end, chat-whatif, chat-whatif-critical, guided-plan-list, chat-show-card, chat-lock-card, chat-do-them-all-*, chat-activity-done, chat-activity-failed, chat-writeup, chat-end-brief, guided-batch-partial, chat-details-round-trip, chat-limit-notice) were not reopened here; the review's navigation rows (chat-accept-grammar, chat-opening-free, chat-wide, guided-batch-confirm, guided-plan, guided-end-partial, chat-from-sidebar, chat-opening, chat-strip, connect-from-settings, daily-plan-act, guided-end-all-done, paywall-with-watch) are closed by section 7.

### Checks on this tree

| Command | Result |
|---|---|
| `pnpm -r typecheck` | exit 0 (core, desktop app and qa tsconfigs) |
| `pnpm -r test` | core 90 files, 996 tests; desktop 133 files, 1556 tests; all green |
| `CARGO_TARGET_DIR=target-check cargo test` (src-tauri, untouched by implementation) | green: 11, 2 and 5 tests in the integration binaries, 1 ignored, doc-tests 0 |
| `CARGO_TARGET_DIR=target-check cargo clippy --all-targets -- -D warnings` | Finished, no warning |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | built (one 675 kB chunk warning, as before) |
| `pnpm exec tsx scripts/contrast.ts` | all pairs pass |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1533` | built after the last source edit; the server was stopped at the end of the pass |
| `pnpm exec tsx qa/snap.ts --port 1533 --out qa/screenshots/nav` | Not finished: the pass had to end while the walk was running, 223 shots written and no warning or error in its log at that point (expert, ai and the first guided shots). `qa/axe.ts`, `qa/motion.ts` and `qa/webkit.ts` were not run in this pass; the integration section above records their last clean run on the same lanes' tree before the two edits here (which touch no CSS and no screen DOM). Rerun: `cd apps/desktop && VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-95 && pnpm exec vite preview --outDir /tmp/talos-demo-dist-95 --port 1533 --strictPort`, then `pnpm exec tsx qa/snap.ts --port 1533 --out qa/screenshots/nav`, `qa/axe.ts`, `qa/motion.ts`, `qa/webkit.ts` with `--port 1533`. |

Read on the shots written (light and dark, 900 and 1100): the Overview, All checks, a finding from All checks (the strip's Back, the "All checks" row lit, no page head), Settings with the licence pill under the Settings row, the chat from the sidebar with the Chat row lit, the expert welcome (no strip, as since v0.2; the guided welcome is the `.shell-bare` one with the strip). Nothing needed a fix. The 1512 shots and the polish shots in the chat walk were not reached in this pass.

Only a real Mac can verify: the sidebar in the Tauri window (drag region, the traffic lights beside the brand), the menu bar window's Show me opening Your week through `watch:open week` end to end (the Rust `OpenScreen` side is implementation's), the live recheck timing behind the maintainer's "Checking it worked" still-working row, and the Connect screen's new body in the real sign-in flow.


## Iteration 5 P8: the recipe card in the chat (implementation, chat lane, 2026-10-18)

DESIGN-ITERATION-5 section 8 on the desktop side, over the P7 engine in HEAD (`buildRecipe`, `fix_recipe`, `CARD_KIND_FOR.fix_recipe = "batch"`). The recipe card is the batch card in a recipe mode, never a new card kind: `data-kind="batch"` stays, `data-recipe="true"` marks it, so every batch assertion and `walk.ts` lookup by step id keep working.

What the code does:

- `chat/state.ts`: `ChipId` loses `do_them_all` and `fix_what_you_can`, gains `do_it_for_me`; `RecipeCardState { document, ticked }`; `CardSeed.recipe?`; the card message's `recipe: RecipeCardState | null`; two actions, `recipe_toggled {cardId, ruleId}` and `recipe_narrowed {at, ruleIds}` (no card id: every idle recipe card and every demoted recipe row follows `allowed.batch` at once).
- `chat/cards.ts`: `narrowedBatch(plan, ruleIds)` and `stepForIntent` for `fix_recipe` (the plan's own batch step narrowed, contract 3); `recipeSeed(document, plan, rows)` (null when `document.run` is empty: the caller falls through); `cardFor` for `fix_recipe` calls `buildRecipe(plan, allowed, { reportId: plan.reportId }, intent)` with `rows = allowed.batch`; `cardContent`'s batch branch draws the recipe with `RECIPE.title`, `checklist` (one row per `card.ruleIds`, ticked from `recipe.ticked`), `meta` = `BATCH.password` only when `facts.needsPassword`, `later` = the `needs_choice` and `needs_passphrase` entries of `document.later` as headlines (one per rule), `foot` = `ACTIVITY.recipe.rest` when `document.later` is non-empty. The plain batch card now also drops its password body when no id needs one (contract 5).
- `chat/reduce.ts`: `cardMessage` and `demoteIdle` carry `recipe`; `recipe_toggled` flips a tick on an idle card and narrows `step.ruleIds` to the ticks (so the walk's rows and the tap read the same set); `recipe_narrowed` filters rows and ticks on idle cards and on rows, collapses a card left with no row to `CHAT.staleDone` (the `card_stale` path, factored as `staleCard`) and drops an emptied row.
- `chat/controller.ts`: chip `do_it_for_me` echoes, builds the app's recipe over `recipeRows(allowed)` (allowed.batch less the ids of `bridge.active`, the "What's next?" rule), and starts the walk with the recipe card or, when `run` is empty, `nextStep()`'s own card (the single-batchable case); with nothing to land, `endIfDone()` or `CHAT.stillChecking` when the only undone step is active. A validated `fix_recipe` lands through `cardFor` with the same rows filter and, when the first card is a recipe, starts the walk before `model_ready` (the walk message with the checklist, headline null, then the card), so the typed path goes on after the run as the chip does (refuter finding 6). The primary on a recipe card re-derives `run = ticked ∩ allowed().batch` and starts `{ ...batchStep, ruleIds: run }`, or stales the card with `CHAT.staleDone` when empty. `narrowRecipes()` runs in `afterSettle`; the hook runs the same pass. `routedFromBatch` now reads the finding's `fix.apply.kind === "in_app"` for a show step (the plan draws a show step for an in-app rule only by routing it out of the batch), so the failed item's show step is still offered first after the batch step was narrowed. An accept with the walk on schedules the walk's next tick, so the recipe card comes back without the accepted row. `fixWhatYouCan` is gone from the controller.
- `chat/useChat.ts`: the stale effect also dispatches `recipe_narrowed` with `allowed().batch`, keyed on `done`, `scanState` and `plan` (refuter finding 1); `fixable` left the chip facts.
- `chat/chips.ts`: the opening pushes `do_it_for_me` in place of the two chips: three chips with the urgent card live, four otherwise.
- `chat/ChatCard.tsx`: `recipe: message.recipe` in the content seed; the password line is derived over the ticked ids (a plain batch over its ids) from the report's `needsPassword`, unknown reads as asking; idle draws `ul.guided-list.recipe-list > li.guided-row > label > input[type=checkbox] + span`, then the meta, then `p.chat-recipe-then` + a `GuidedList` of the later headlines, the primary, the link, `p.chat-recipe-rest`; working and resolved draw no checkbox (the activity rows and the done rows take over).
- `chat/walk.ts`: `cardForStep(messages, stepId, ruleId)` picks the newest card whose batch step names the rule, so after a partial recipe the ran rows read the recipe's outcome and the unticked ones read the narrowed batch card or pend (refuter finding 2).
- `guided/chat-bridge.ts`: `narrowBatch` after `readBatchOutcome`: the chat plan's batch step keeps the ids neither fixed, routed nor left alone; untouched when nothing is left (stepDone counts it done and the walk's count does not jump) or nothing changed. `core.setPhase` is synchronous on `core.phase`, so the `setActive(null)` that follows keeps the narrowed plan (pinned in useGuided.chat.test.ts).
- `packages/core/src/chat/allowed.ts` (region-local, one line): `barred` also holds `memory.accepted`. The bridge's own accept writes memory without a plan rebuild (`writeMemory` sets `lastSaved`, so useGuided's rebuild branch does not fire), and without this the accepted id stayed in `allowed.batch` and the recipe row stayed. Core's 302 chat and explainer tests hold.
- `adapters/demo-explainer.ts`: `chat_reply=recipe`, a `fix_recipe` naming every other batch id (002 and 003 on the licensed dev machine) plus 022; `demo-boot.ts` gained one doc line. `guided/copy.ts`: `RECIPE.title` "I can fix these now." (1.00), `RECIPE.then` "Then I'll ask you about:" (1.17), `CHAT.chips.doItForMe` (12), `ACTIVITY.recipe.rest` (28, 1.00); `copy.test.ts` pins them under the banned list and the counter, the chip count is 8. `styles/chat.css`: `.recipe-list label`, the checkbox margin, `.chat-recipe-rest`; the checkbox colour is components.css's existing rule.
- docs/design/SECURITY-DETAILS.md "The chat task": the section 8 sentence appended.

Tests added: cards.test.ts (the narrowed step, cardFor's recipe, the content branches), state.test.ts (toggle, narrowing, the stale collapse, a demoted row's ticks and narrowing), walk.test.ts (the resolved recipe over two ids beside an idle batch over the other two: ok, ok, running, running, done 2), ChatCard.test.tsx (the DOM order, the ticks, the toggle handler, no password line for a user-level tick, no checkbox while working or resolved), useGuided.chat.test.ts (a two-of-four run narrows the plan's batch step to the other two, the batch stays undone, no attempted id among the undone). The controller cases of section 8 (the chip, the partial recipe's ticks, the tap sequence, the stale card, the no-re-offer rule, the fall-throughs) are in `chat/useChat.recipe.test.tsx`, written by the tests lane against this build; 8 pass. chips.test.ts, ChatScreen.focus.test.tsx (the first case now waits the walk's tick, since "Do it for me" walks), ChatTranscript.test.tsx, state.test.ts:453 and useChat.test.tsx moved to the new chip.

Deviations from the plan and the brief:

- The "then I'll ask you" rows are drawn, but only for `needs_choice` and `needs_passphrase` entries (022, 029), never for show steps or the permission step (refuter finding 3); measured at 900x600 the recipe card's primary ends at 314 px with the log at the bottom.
- The "nobody can do from an app" rows (section 2's fourth group) are not drawn: those rules have no plan step and section 2 adds nothing beyond the foot line.
- The Developer-mode JSON block (`RECIPE.json`, FixSheet.tsx) is not built: outside the brief's scope list and A's file; `recipe.document` stays on the card message for it.
- `BATCH.password` is still the two-sentence line; the one-sentence cut lands with P9. Nothing in P8 pins its text.
- `BatchStep.tsx` keeps its `GuidedList` (the optional DOM sharing was skipped so the guided shots do not re-baseline).
- No typed grammar form for "fix everything": the model path answers it (`chat_reply=recipe` in the demo).

One fix outside section 8, found by the chat walk: `chat/scroll.ts` jumps a restored transcript to the foot in a layout effect at mount when the log overflows. Before, a log restored after Back (`finding-back-from-chat`) relied on the ResizeObserver's first tick to scroll, and the walk's fold check at 900x600 read the details card's primary at 609 px (scrollTop 0) twice in a row on this tree; replays outside the walk always saw it scrolled. Not a P8 regression (P8 touches neither the scroll hook nor the restore path), but the chat walk could not pass it.

Read on the static build (port 1540, light and dark, 1100 and 900, `qa/scratch/p8/shots.ts`): the recipe card (four ticked rows, the password line under them, "Then I'll ask you about:" with the shared folder, the primary, the link, the foot, the walk's progress line above); the model's partial recipe after a typed "fix everything" (two ticked, two unticked, the card under the model block and the walk message); the run of a partial recipe ("Done. 2 things fixed." with two done rows, then the shared folder's own card idle and the result chips); "Do it for me" with every row fixed, then the shared folder card; the stale case (three rows after "leave the firewall alone" and its primary, the walk bringing the card back); the free version (no recipe card, the walk's first card is the firewall fix with its own primary). The recipe card's primary ends at 314 px at 900x600 with the log at the foot.

### Checks on this tree (chat lane)

| Command | Result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` (app and qa tsconfigs) | exit 0 |
| `pnpm --filter @talos/core typecheck` | exit 0 |
| `pnpm -r test` | core 90 files, 996 tests; desktop 134 files, 1575 tests and 1 todo (the tests lane's gate case); all green |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1540` | built after the last source edit (scroll.ts); the preview was stopped at the end of the lane |
| `pnpm exec tsx qa/snap.ts --port 1540 --out /tmp/talos-p8-shots --only chat` | exit 0, 345 shots, no warning: `chat-opening` with three chips, `chat-batch-card`, `chat-activity-*`, `chat-whats-next-after-batch`, `chat-recipe-card`, `chat-recipe-partial`, `chat-recipe-later`, `chat-recipe-stale`, `chat-recipe-unlicensed`, `chat-do-them-all-*` all pass, with `assertCardGaps` on the idle recipe card. The first two runs stopped at `finding-back-from-chat` (900x600, the restore scroll race above) before the scroll.ts fix. |
| `qa/axe.ts`, `qa/motion.ts`, `qa/webkit.ts`, cargo | not run in this lane (no Rust change; the WebKit opening's chip count was changed to three by the harness lane) |

Open for the integrator: `apps/desktop/src/chat/useChat.recipe.test.tsx` (the tests lane's file) gates its cases on the controller landing the recipe card; the gate can go. The `BATCH.password` cut (P9), the Developer JSON block and the "nobody can do from an app" rows stay as listed above. DESIGN-ITERATION-5 section 8's "As built, chat side" note and TASKS row 34 are the final-check agent's.

## Iteration 5 P8: integration of the chat and pins lanes (2026-10-18)

The two lanes meet on one tree. The pins lane's gate in `apps/desktop/src/chat/useChat.recipe.test.tsx` (`recipeLanded`, `describe.runIf`) is gone: the controller's `do_it_for_me` handler seeds the card, so the nine cases run plainly and the todo placeholder is dropped. One CSS line in `styles/chat.css`: the `GuidedList` under `p.chat-recipe-then` loses its 12 px top margin (2 px), so the later rows sit under their label as one block instead of reading as a detached paragraph.

Read against section 8's mock-up on this build (light and dark, 1100 and 900): `chat-recipe-card` draws the headline, four ticked rows, the password line, the later label with the shared folder, the primary, the link and the foot; `chat-recipe-partial` two ticked and two unticked; `chat-recipe-later` the run's four done rows and then the shared folder's own card; `chat-recipe-stale` three rows without the firewall after the accept; `chat-recipe-unlicensed` no recipe card, the walk's firewall card with the checklist above it. The primary sits at about 292 px at 900x600. `chat-activity-batch` reads "Fixing 3 things" against four "working" rows in the walk's checklist: the fixing event's `count` is the admin block (packages/core/src/activity/types.ts:45) and AirDrop is user level, so that is by design. The pins lane's open issue on `chat-recipe-stale` (the accepted id staying in `allowed.batch`) is closed by the chat lane's `memory.accepted` line in `allowed.ts`; `finding-back-from-chat` passed on both runs after the `scroll.ts` fix.

Still open: `BATCH.password` is two sentences until P9; the Developer-mode JSON block is not built; `demo-boot.ts` changed one existing doc comment rather than appending; the one-line `allowed.ts` edit is in the other session's shared file.

| Command | Result |
|---|---|
| `pnpm -r typecheck` | core and desktop (app and qa tsconfigs), exit 0 |
| `pnpm -r test` | core 90 files, 996 tests; desktop 134 files, 1575 tests; no todo |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-1542`, `vite preview --port 1542` | built twice (before and after the chat.css line); stopped at the end |
| `pnpm exec tsx qa/snap.ts --port 1542 --out qa/screenshots/recipe --only chat` | exit 0 both runs, 345 shots, no warning |
| `pnpm exec tsx qa/axe.ts --port 1542 --only chat` | exit 0 both runs, 0 violations |

## Iteration 5 P8: the recipe card, final check (2026-10-18)

The integrated tree: the chat lane's card and controller, the pins lane's tests and harness shots, the integration lane's one CSS line, and the review fixes that followed. The card is the batch card in a recipe mode (`data-kind="batch"`, `data-recipe="true"`) drawn from `buildRecipe` with `RECIPE.title`, one ticked row per id in `allowed.batch` (the model's `ruleIds` pre-ticked and the rest unticked; the "Do it for me" chip ticks all), the password line only when a ticked id needs one, "Then I'll ask you about:" over the `needs_choice` and `needs_passphrase` entries of `document.later` (the shared folder and the SSH key), `BATCH.button`, `BATCH.later` and the foot `ACTIVITY.recipe.rest`. The primary is one path for the recipe and the plain batch card: it waits while the scan is busy, filters the ticks against the live `allowed.batch` at the tap, runs the plan's batch step narrowed to that set and marks the card stale with `CHAT.staleDone` only when every ticked row has gone; with rows and no tick it is disabled. While the card works it lists its ticked headlines above the activity rows; the walk's checklist folds the recipe's rows into one row under `RECIPE.title` and keeps the later ids out of the next-two slice (`WalkRow.folded`); the lead line is null under a recipe card. A model `fix_recipe` lands the same card after the model block and starts the walk before `model_ready`, so a typed "fix everything" goes on after the run as the chip does. A recipe never lists an id in `bridge.active`; `recipe_narrowed` runs after each settle and only while the scan is ready, so a section recheck leaves idle cards and demoted rows (now "I can fix N things for you now.") whole.

The fall-throughs: `run` empty (the free version, one choice-free fix) draws the walk's own fix card and no recipe card; nothing to land gives `endIfDone()` or `CHAT.stillChecking` while the only undone step is active; after a partial run `chat-bridge.ts` narrows the plan's batch step to the ids neither fixed, routed nor left alone and the walk lands the next undone card (`walkNext` can land 022 before a routed show step; reported, not changed).

Review fixes on this tree, all pinned by tests: the unified batch primary (findings 1, 3, 7), the recipe seed sorted ahead of the other Mac-changing cards and the typed path walking (6), `startWalk`'s `lead` parameter (9), `narrowRecipes` and the `useChat` stale effect guarded on `allowed.kinds` and `scanState.kind === "ready"` (5), the demoted row's count (12), `explainRuleId` from the first tick (14), the disabled all-unticked primary and the working card's row list (3, 11), the fold (10), the later rows' indent (13), `chat-recipe-later` unticking a row and pinning the preview arg to `["TL-MAC-002","TL-MAC-003","TL-MAC-011"]` (2), one SECURITY-MODEL sentence (4).

Read on this build (light and dark, 1100 and 900): `chat-recipe-card` draws the headline, four ticked rows, the password line, "Then I'll ask you about:" with the shared folder indented to the ticked text, the primary, the link and the foot; `chat-recipe-partial` two ticked and two unticked under the model block; `chat-recipe-later` "Done. 3 things fixed." with three done rows and then the shared folder's own card with its primary and "Do this later"; `chat-recipe-stale` three rows without the firewall after the accept; `chat-recipe-unlicensed` no recipe card, the walk's "Do it for me" message with the one-at-a-time lead and "0 of 3 done", then the firewall fix card. At 900x600 the idle card is scrolled to its foot, so the folded checklist above it is not in frame; `walk.test.ts` pins the fold. Nothing to fix from the shots.

| Command | Result |
|---|---|
| `pnpm -r typecheck` | core and desktop (app and qa tsconfigs), exit 0 |
| `pnpm -r test` | core 90 files, 996 tests; desktop 134 files, 1582 tests; no todo |
| `CARGO_TARGET_DIR=target-check cargo test` | green, untouched by the chat side |
| `CARGO_TARGET_DIR=target-check cargo clippy --all-targets -- -D warnings` | clean |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | exit 0 (main chunk 681 kB, the usual size warning) |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-1543`, `vite preview --port 1543` | built after the last source edit; the preview was stopped at the end |
| `pnpm exec tsx qa/snap.ts --port 1543 --out qa/screenshots/recipe` (the whole walk) | exit 0, 1256 shots, no warning; the dir is git-ignored |
| `pnpm exec tsx qa/axe.ts --port 1543` | exit 0, 32 violations, 0 serious or critical; reruns `--only chat` 0 violations and `--only watch` 32 moderate `page-has-heading-one` on the watch-window states (no h1 by design, as before) |
| `pnpm exec tsx qa/motion.ts --port 1543` | every moment measured, exit 0 |
| `pnpm exec tsx qa/webkit.ts --port 1543` | 2 shots, exit 0 |
| `pnpm exec tsx scripts/contrast.ts` | all pairs pass |

Only a real Mac can verify: a real recipe run (one macOS dialog for the admin block, the user-level AirDrop row running without one, the rows in Rust's preview order), the 034 recheck through `launchctl print`, a partial run's failed item and the show step that follows it, and the model's own `fix_recipe` from a live provider. Still open: `BATCH.password` is two sentences until P9; the Developer-mode JSON block (`RECIPE.json`, FixSheet.tsx) is not built; no typed grammar form for "fix everything"; docs/design/DESIGN-CHAT.md:328, DESIGN-AGENT.md section 1 and DESIGN-AI.md:256 are not edited; the "nobody can do from an app" rows are not drawn.

## Busy slots and "later": review fixes (2026-10-18)

The review of the busy-slot pass found fifteen points; thirteen are applied on this tree, all pinned by tests. `reduce.ts` gives `busy` its own `failureNotice` case, so a second busy reads `CHAT.busyExplain` with "Try again" and never "didn't answer" (`state.test.ts`, `useChat.test.tsx`). `CHAT.busyExplain` is "One moment. I'm still writing something else." (1.57 on the counter; "the last one" had no referent when the port itself was busy) and `CHAT.laterNoCard` is "Nothing is open to put off." (nothing on that screen can be tapped). `EXPLAIN.busy` is removed. The controller reads the stream before the `model_failed` dispatch (the ref lags by a render), so the one re-send keeps the envelope built at the first send instead of rebuilding it over the current plan (`useChat.test.tsx`, "carries the envelope"). A typed "later" lands `CHAT.ok` under the person's turn after the card is put off, so a typed message never ends on nothing (the harness waits for it in `chat-later-typed`). In `useScan`, Stop on the running explanation ends it and the next waiting tap starts, so a queued panel is never left open and blank; the fixed queue cap is gone (the reducer refuses duplicates and the running target, so the bound is the rules on screen). In `ExplainPanel`, Stop on a queued target takes it out of the queue and closes the disclosure, and a target neither streaming nor queued no longer reads Writing while another one runs. `StepFrame` gains `authoredWhy`, which the walk-through's batch step passes so its disclosure opens on the authored why (`BatchStep.test.tsx`). DESIGN-AI-PRESENCE moment 2 and the "As built" paragraphs of DESIGN-CHAT and DESIGN-CHAT-UI now record the built behaviour.

Not applied: the re-ask effect keyed on the slot settling (finding 13) is not needed once Stop drains the queue, the cap is gone and Stop on a queued target closes the disclosure; the typecheck finding (15) asked for no change. Left for the maintainer: when a reply re-lands a card for the rule whose Explain disclosure was open (`chat-busy-queued`), the new card lands with the disclosure closed; the text the person watched being written is in the cache and one tap shows it at once. The demo's canned reply repeats the explanation's gist, so the shot hides the loss; a live model's two texts differ. A fix would seed the new card with the disclosure open; not done here.

| Command | Result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | app and qa tsconfigs, exit 0 |
| `pnpm --filter @talos/desktop exec vitest run` | 137 files, 1648 tests |
| `VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist-95` | exit 0 |
| `pnpm exec tsx qa/snap.ts --port 1595 --only chat --out /tmp/talos-shots-95` | 369 shots, exit 0 (static preview, the busy-later scenes included) |

Core and Rust were not touched by these fixes and were not re-run here.

## Busy slots and "later": final check (2026-10-18)

the maintainer's report (17:55, live build, Claude connected): on the chat's show card ("Your last backup is over a week old", the watcher running) the Explain disclosure read "Another explanation is still being written. Wait for it to finish."; the person typed "i will do this later" and got "Claude didn't answer." with Try again and "Calls this check-up: 1". His words: "how can we prevent those situations? also there is no explanation at all which from the user pov is very frustrating".

Four causes, four fixes on this tree:

1. A typed "i will do this later" was a model turn, so it needed the one Claude slot the explanation held. Now the later forms ("i will do this later", "i'll do it later", "later", "maybe later", "not now", "skip this", "skip it", "leave it for now", "remind me later"; case and a trailing full stop or exclamation ignored; a question mark or extra words keep it a model turn) are the `snooze` grammar in `chat/grammar.ts`, resolved to the newest card's rule at zero calls: the card is put off as its "Do this later" link would and `CHAT.ok` ("OK.") lands under the turn; with nothing open the app answers `CHAT.laterNoCard` ("Nothing is open to put off.").
2. The port's `busy` failure was mapped to "didn't answer" with Try again. Now a typed turn or "Why?" chip that meets a running explanation is drawn at once with `CHAT.busyExplain` ("One moment. I'm still writing something else.") and the Writing block, no chip, no call, and goes out on its own once the slot settles; a turn that went out and came back `busy` takes the same line and is re-sent once after 1500 ms with the envelope built at the first send; a second busy keeps the busy line with Try again (its own `failureNotice` case in `chat/reduce.ts`). "didn't answer" is never drawn for a busy slot.
3. An Explain tapped while another ran read the busy sentence. Now the taps queue in `scan/useScan.ts` in tap order (no fixed cap; the reducer refuses a duplicate and the running target), Stop on the running one starts the next, Stop on a waiting one takes it out and closes its disclosure, and `ExplainPanel` opens on the authored `guided.why` with "Writing" under it until the model's text lands. `EXPLAIN.busy` is removed; `labels.ts` keeps `EXPLAINER_FAILURE_LABELS.busy` for a real adapter busy, which the queue makes unreachable from the panel.
4. The cached step line from `last-brief.json` was not drawn under a show card once its watcher ran. Now `ChatCard.tsx` keeps `.chat-step-line` on a show card while it works, after "Check again" and before the disclosure (DESIGN-AI-PRESENCE moment 2 records the chat's exception).

The other session's Rust change (67b944d, `ai/claude_code.rs`, `QUEUE_WAIT` 45 s): a person-started Claude request that finds the slot held by another person-started one waits up to 45 s and then runs, its cancel flag live from the moment it queues so Stop during the wait returns `cancelled`; a second waiter, or the watch, still gets `busy` at once. So on Claude the chat sees `busy` only when two requests are already in line, and the chat's own line and re-send above cover that case.

Read on this build (`qa/screenshots/busy-later`, light and dark, 1100 and 900): `chat-busy-explain` and `chat-busy-queued` end the same way, the one person turn "why does the disk matter?", "One moment. I'm still writing something else." under it, the reply quoted under the same turn, the disk card re-landed, no Try again and no "didn't answer"; `chat-later-typed` the disk show card resolved "OK, I'll remind you another day.", the typed "i will do this later", "OK." under it, the result chips, no model block; `chat-later-no-card` "Nothing is open to put off." under "later"; `chat-explain-queued` the recipe card's disclosure with the demo's canned model text for the first rule after the two queued taps and the cached re-tap, the three other headlines under it (the demo's text "Because this Mac leaves the house with you, this is worth sorting out." is `demo-explainer.ts:361`, not the authored why); `chat-show-step-line` the watching show card with "Watching for the change", the body, "Check again", the step line "This one is worth doing this week because this Mac leaves the house with you." and then "Explain this". Nothing in the four shots needed a fix. Two readings, not changed: the busy line stays above the reply once it lands (the transcript keeps what was said, as designed); the active headline in the disclosure's list carries `aria-pressed` but no CSS marks it.

One edit in this check: `src/app/App.reopen.test.ts` gives its case 15 s. Its steps finish in about 230 ms; the `await import("../App")` alone took 0.85 to 2.1 s on this Mac and crossed the 5 s default under the full suite's worker load, failing the case once in `pnpm -r test` and once in a second full run while passing alone.

| Command | Result |
|---|---|
| `pnpm -r typecheck` | core and desktop (app and qa tsconfigs), exit 0 |
| `pnpm -r test` | core 93 files, 1063 tests; desktop 137 files, 1648 tests; green after the timeout edit above (the first run failed that one case by timeout) |
| `CARGO_TARGET_DIR=target-check cargo test` (src-tauri, untouched by this pass) | green: 575 unit tests, 11 ignored; the integration binaries 1, 8, 1, 2, 2, 1, 3, 2, 11, 2, 5 passed with 2 more ignored; doc-tests 0 |
| `CARGO_TARGET_DIR=target-check cargo clippy --all-targets -- -D warnings` | Finished, no warning |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | exit 0 (main chunk 686 kB, the usual size warning) |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-1564`, `vite preview --port 1564` | built after the last source edit; the preview was stopped at the end |
| `pnpm exec tsx qa/snap.ts --port 1564 --out qa/screenshots/busy-later` (the whole walk) | exit 0, 1296 shots, no layout warning; the dir is git-ignored |
| `pnpm exec tsx qa/axe.ts --port 1564` | exit 0, 32 violations, 0 serious or critical: all `page-has-heading-one` (moderate) on the watch-window states, no h1 by design, as before |
| `pnpm exec tsx qa/motion.ts --port 1564` | 31 moments ok, exit 0 |
| `pnpm exec tsx qa/webkit.ts --port 1564` | 2 shots, exit 0 |
| `pnpm exec tsx scripts/contrast.ts` | all pairs pass |

Only a real Mac can verify: the maintainer's moment itself on Claude, a long explanation running when a turn is typed (the Rust wait holds the turn up to 45 s, the chat draws the busy line and the Writing block meanwhile, and the turn goes out when the explanation ends); Stop during that wait returning `cancelled`; a second person-started request behind a waiter coming back `busy` and the chat's one re-send covering it; the step line under the show card from a real `last-brief.json`. Still open: a typed grammar form for "fix everything"; the `aria-pressed` headline with no visual; a reply that re-lands a card for the rule whose disclosure was open lands it closed (the text is in the cache, one tap shows it); the `personFirst` wrapper does not serialise the chat with the explain slot on ChatGPT.

## Journal, chat side (implementation, chat lane, 2026-10-18)

DESIGN-JOURNAL section 5 as built on this tree: the chip "What did you check?" (`what_checked`, third in the nothing row and the opening with nothing undone, fourth after the end message, its own `scope` row), the four typed coverage forms in `chat/grammar.ts`, `chat/scope-lines.ts` with `scopeLines(doc, { watchOn })` and `scopeEmpty(doc)`, `chat/ChatScope.tsx`, the `JOURNAL` copy block, the `.chat-scope` region in `styles/chat.css`, `useChat`'s `scopeRef` gated on `settings.explainer.provider !== "apple"`, and the four `chat-scope-*` shots. Read on a static demo build on port 1570, light and dark, 1100x760 and 900x600, through a throwaway runner over `walkChat` (the six shots `chat-opening-nothing`, `chat-end`, `chat-scope`, `chat-scope-empty`, `chat-scope-typed`, `chat-scope-watch-off`; the runner was deleted). Two readings changed the shots: the demo asks for its readings on landing and the log keeps those calls, so the week base reads "Your AI was asked 33 times: 24 by the watch, 7 in the chat, 2 about the check-up." and the harness pins the watch and chat figures and the sum; `chat-scope-empty` runs on the hardened fixture with `daily_reading=1`, so no reading call lands and the empty seed stays empty. The review pass after the first walk changed four lines against section 5's copy table: the calls line splits the check-up readings and explanations out of the chat figure, the fixes line counts only fixes that held and adds "Fix attempts that did not hold: {n}." (the week seed reads 1 and 2, not the sample's 3), the watch-off line keeps the past cycles ("The menu bar watch is off now. It ran ...") and reads the short off line only when none ran, and the browsers area is "Browser add-ons" as the gap sentence names it. Open for the maintainer: a cleared log reads the same empty line as a fresh install ("I haven't kept a log yet"); a second string keyed on `doc.window.cleared` would be truer.

| Command | Result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | app and qa tsconfigs, exit 0 |
| `pnpm exec vitest run` (apps/desktop) | 139 files, 1669 tests, green (copy, chips, grammar, scope-lines, ChatScope, ChatTranscript and the useChat JOURNAL region among them) |
| `pnpm exec vitest run test/explainer/{context,remote,on-device-prompt}.test.ts` (packages/core, untouched by this lane) | 3 files, 104 tests, green |
| `VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1570` | built after the last source edit; the preview was stopped at the end |
| the six chat shots above on port 1570 | 24 captures, every assertion held: no `/`, `TL-MAC-`, `sig.` or `probe.` in the message, five `li` on the week seed, "Open Settings" reaches the Settings heading and Back restores the transcript, at most four chips, no `chat` call, no URL recorded |

Not run here: the whole `qa/snap.ts` walk, `axe.ts`, `motion.ts`, `webkit.ts`, `cargo` (nothing in src-tauri changed in this lane).

Integration run (2026-10-18, static demo build on port 1571, both lanes reconciled; the other session's watch and Settings refactor was landing on the same tree):

| Command | Result |
|---|---|
| `pnpm -r typecheck` | exit 0 on the final tree (core, app and qa tsconfigs); earlier runs during the other session's watch refactor failed in its files only, never in the chat lane's |
| `pnpm -r test` | exit 0 on the final tree: core 93 files, 1063 tests; desktop 138 files, 1641 tests; an earlier run mid-refactor failed only in the other session's files (`src/watch/**`, `demo-watch.test.ts`, `App.test.ts`, `shell.test.ts`, `screens.test.ts`, core `test/journal/scope.test.ts` and `test/watch/*`), never in the chat lane's |
| `pnpm exec tsx qa/snap.ts --port 1571 --out qa/screenshots/journal-chat --only chat` | exit 0, 381 shots; the four `chat-scope-*` shots read against DESIGN-JOURNAL section 5 in both schemes and sizes: the lead, the lines, the five bullets, the hint, "Open Settings", the three-chip row; the empty line alone; the watch-off line in place of the count line |
| `pnpm exec tsx qa/axe.ts --port 1571 --only chat` | exit 0, 0 violations |

## Simplification, the watch side (P3, P4, P5), 2026-10-18

| command | result |
|---|---|
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` (target-check) | clean |
| `cargo test` | lib 580 passed, 0 failed, 11 ignored; every integration target ok (watch_cases_contract pins the look body and the 26 window heights) |
| `pnpm -r typecheck` | clean (desktop and qa) |
| desktop vitest, `src/adapters src/app src/journal src/watch src/screens src/settings` | 646 passed; the whole suite re-run by the chat side after its three deletions |
| `qa/snap.ts --only watch` on a static build | 201 shots, exit 0, no height warning; `axe.ts --only watch` 0 serious or critical (20 moderate heading-one on the 320 px window, the baseline) |

What is in: notifications graded by threat (nothing on calm; one quiet notification per rolling day on worth a look, only on a transition from calm with an item; act now as before; both taps open `watch`); the window in four rows (state word, the judge's sentence or the authored line, one button, Open Talos Labs; cap 240 px, tallest state 228); Settings in six sections, the watch switch writing the login item, the notify switch named for both grades. Seen on the shots: `watch-window-look-reason` reads the judge's sentence as plain text under the state word with "Show me"; `settings-watch` shows the six sections in order with the sidebar still present until the chat side's P0 lands.

Left for a real Mac: the quiet banner and its tap landing on the chat's watch card (the card is the chat side's P3 half); the login item written by the watch switch on a signed build; the window heights at 320 px with the judge's sentence.


## The journal in the chat (2026-10-18, late evening)

The chat side of docs/design/DESIGN-JOURNAL.md section 5 landed (TASKS row 39): the "What did you check?" chip with its zero-call app answer built by `scopeLines(doc)` from the scope document, the four typed forms (curly apostrophes normalised), `ChatScope.tsx` for the `scope` label, the `JOURNAL` copy block, and the scope document in the remote chat context only (`ExplainerContext.scope`, capped at 3 000 characters, stripped from every on-device prompt and from the explain, prioritise, ask and checkup tasks; the canary test proves a journal line with an injection string never reaches the context).

Review fixes applied in the same pass: the fixes line counts attempts that held and names the ones that did not; the calls line splits the watch, the chat and the check-up readings; the watch-off line follows the live switch and reports the cycles already journaled; the empty-journal answer is announced; `readScope()` failures fall back to the empty line; the two time-dependent tests run in local time so every zone passes.

| check | result |
|---|---|
| pnpm -r typecheck | pass |
| pnpm -r test | core 93 files, 1 063 tests; desktop 138 files, 1 642 tests |
| cargo test, clippy, fmt (target-check) | 580 passed, 11 ignored; clean; clean |
| pnpm --filter @talos/desktop build | pass |
| qa/snap.ts --only chat (port 1571, integration run) | 381 shots, exit 0 |
| qa/axe.ts --only chat | 0 violations |
| scripts/contrast.ts | all pairs pass |
| whole walk, motion, WebKit | not re-run in this pass (the final-check agent was cut at 218 shots); the Simplification P0 pass below walks the whole tree |

Shots: `apps/desktop/qa/screenshots/journal-chat` (the chat walk) and `journal-chat-fix` (the fix pass's captures). Only a real Mac can verify a scope built from a real journal over days, the model answering a coverage question on ChatGPT and Claude with the scope in the context, and the Apple provider sending none.


## The home, version 2 (2026-10-19)

The course correction of docs/archive/DESIGN-HOME-V2.md (TASKS row 44): the check-up panel beside the chat, the chat restyled, one primary per window. Built by the stages panelA, chat, panelB, layout and permission; this pass re-targeted the harness, the motion and WebKit scripts and the docs, fixed what the stages left open (the look and act cards waiting for the opening, the folded bar's primary quiet behind a live chat card, a log accept card removing its row from the panel, the duplicate `checkup/PanelBar.tsx` dropped for `guided/screens/HomeBar.tsx`, the daily word's fade on the panel eyebrow) and read every `home-*` shot against `docs/mocks/home-v2/`.

| check | result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` (src and qa) | pass |
| `pnpm --filter @talos/core typecheck`, `test` | pass; 93 files, 1 063 tests |
| desktop `vitest run` | 142 files, 1 697 tests, 16 skipped (the walk-through's) |
| `qa/snap.ts --port 1602 --only guided --out qa/screenshots/home-v2` (static build) | 90 shots, exit 0 |
| `qa/snap.ts --only chat` | 356 shots, exit 2: four warnings, all `home-chat-pill` (no pill after a wheel scroll to the top and a chip; the hook follows the append) |
| `qa/snap.ts --only ai`, `--only accept` (`qa/screenshots/home-v2-pre`) | 124 and 20 shots, exit 0 |
| `qa/snap.ts --only expert` | stops at `fix-confirm-admin` after 80 shots: the sheet no longer reads "macOS will ask for your administrator password" (session A's finding region) |
| `qa/snap.ts --only watch` | stops at `coverage-unlicensed` after 144 shots: the strip's Back reads "Back to Home", the harness expects "Back to Check-up" (session A's watch region; stale since P0's `BACK_LABELS`) |
| `qa/axe.ts --only guided` | 14 violations, 0 serious or critical (heading-order and landmark-unique, the baseline) |
| `qa/axe.ts --only chat` | 212 violations, 0 serious or critical (the same two ids) |
| `qa/motion.ts` | every moment measured: ring fill and replay, watch status, breathe, reading (on the panel eyebrow, hardened fixture), msg-in, dots, caret; six skipped with their reasons |
| `qa/webkit.ts` | `home-result-webkit` and `chat-model-waiting-webkit` green; the log's mask and the scrolled panel body's mask both read non-none in WebKit (the body read at 1100x600 where it scrolls) |
| `scripts/contrast.ts` | all pairs pass |

Shots added (`qa/screenshots/home-v2`, every one a viewport capture; the result and chat states at 1100, 900 and 1512): `home-ready`, `home-diagnosing`, `home-diagnosing-prompting`, `home-diagnosing-reduced`, `home-stopped`, `home-failed`, `home-wide`, `home-result`, `home-result-since`, `home-result-free`, `home-result-unlock`, `home-result-unlocked`, `home-result-untick`, `home-result-accept`, `home-result-left-alone`, `home-result-do-it-typed`, `home-result-only-panes`, `home-result-nothing`, `home-result-stale`, `home-working`, `home-done-walk`, `home-done-partial`, `home-walk-show`, `home-walk-later`, `home-walk-watching`, `home-later-typed`, `home-closing`, `home-check-again`, `home-closing-nothing`, `home-chat`, `home-chat-pill`, `home-chat-thinking`, `home-chat-writing`, `home-chat-grouped`, `home-no-ai`, `home-no-ai-refusal`, `home-watch-look`, `home-watch-act`, `home-gear`, `chat-show-list-typed`, `chat-list-empty`, `home-result-webkit`; every surviving `chat-*` shot re-pinned on the new selectors. Removed: the `home-first-run` and `home-progress*` names, the `chat-opening*`, `chat-recipe*`, `chat-batch-card`, `chat-lock-card`, `chat-show-card`, `chat-activity-*` (batch, done, failed, single-admin, show-watching), `chat-whats-next-after-batch`, `chat-do-them-all-*`, `chat-end*`, `chat-check-again-*`, `chat-busy-queued`, `chat-explain-queued`, `chat-explain-open`, `chat-failed-then-next`, `chat-card-step-line`, `chat-show-step-line`, `chat-divider`, `chat-remind-tomorrow`, `lock-licence-pasted`, `explain-free`, `chat-wide` (the full list and the renames are in `qa/README.md`).

Read against the mocks: `home-ready`, `home-diagnosing`, `home-result` (1100 and 900), `home-result-accept`, `home-working`, `home-done-walk`, `home-walk-later`, `home-closing`, `home-chat`, `home-watch-look`, `home-no-ai-refusal`. They match element by element with the recorded differences: the grade word and the eyebrow's line are the data's ("At risk", the daily line in place of the since line), the browser permission line sits under the rows on the dev machine, the walk card draws one verb and no radio choices, the working rows run together behind the admin dialog, the 900 foot orders the primary before the password line.

Left for a real Mac (DESIGN-HOME-V2 section 7): the maintainer's "chat is not working" transcript reproduced on the maintainer's Mac; one administrator dialog per session across a batch, the walk's cards and a second batch within five minutes; whether any check-up or Settings path raises the dialog; the dialog's wording on the signed build; the two masks in WKWebView; the sticky feet and the folded bar on a trackpad at 900x600; a Claude turn's dots, caret and Stop; the notification tap landing on the look card under the app's name; VoiceOver on the panel; reduced motion on a real display; the licence field inline on a key the maintainer holds.

## The home, version 2, integration (2026-10-19)

The integration pass after the five stages and the harness tail (TASKS row 44): `pnpm -r typecheck` and `pnpm -r test` green at the start, then the open issues the stages left, then the whole walk on a static demo build (port 1603), the shots read against `docs/mocks/home-v2/` at 900, 1100 and 1512 light and dark, and the breaks fixed with region-local edits.

Fixed in this pass: `chat/ChatTranscript.tsx` skips an answer turn with nothing but cards, so a typed "leave the firewall alone" lands its accept card with no empty turn above it; `chat/reduce.ts` no longer reads the diagnosing turn out, so the one status element keeps the panel's progress line while a check runs (`App.test.ts` pins the progress line); `styles/panel.css` draws the one-row foot (900, and 1400 and wider) as the mock does, the password line at the left, then the primary, then Details; `checkup/CheckUpPanel.tsx` puts a space before the permission line's link; `checkup/RecordRows.tsx` draws a done activity row's tick alone; `checkup/WalkCard.tsx` draws "Do this later" on a pane step's walk card (the chat card and the fishy screen keep `SHOW.later`). Harness: `pacedCheckUp` waits for the panel's diagnosing view (the old `p.chat-progress` was the removed `ChatProgress`), `home-diagnosing` waits for the spinner instead of counting it at once, and `home-chat-pill` sends two long replies so the log overflows at 1100x760 before the wheel scroll and asserts the pill and the unmoved log (the earlier warning came from a log that fitted, not from `useStickToBottom`). implementation had already re-targeted `fix-confirm-admin` and `coverage-unlicensed` (commit 84be800). The stale As-built line on two `useScanPacer` instances is gone (the permission stage folded them).

| check | result |
|---|---|
| `pnpm -r typecheck` | pass (core, desktop src and qa) |
| `pnpm -r test` | core 93 files, 1 063 tests; desktop 142 files, 1 697 tests, 16 skipped (the walk-through's) |
| `qa/snap.ts --port 1603 --out qa/screenshots/home-v2` on the final build, per `--only` (expert, guided and ai in parallel, then watch, accept and chat) | 996 shots: expert 233, guided 90, ai 124, watch 173, accept 20, chat 356; exit 0 each, no warnings |
| `qa/axe.ts --only guided` | 14 violations, 0 serious or critical (heading-order and landmark-unique, the baseline) |
| `qa/axe.ts --only chat` | 212 violations, 0 serious or critical (the same two ids) |
| `qa/motion.ts` | 17 ok (ring fill and replay, watch status, breathe, reading, msg-in, dots, caret, each in both modes, and the idle plan screen); six skipped with their reasons |
| `qa/webkit.ts` | `home-result-webkit` and `chat-model-waiting-webkit` written, both masks read |
| `scripts/contrast.ts` | all pairs pass |

Read against the mocks (final build): `home-ready`, `home-diagnosing`, `home-diagnosing-prompting`, `home-stopped`, `home-failed`, `home-wide` (1512), `home-result` (900, 1100, 1512, light and dark), `home-result-free`, `home-result-unlock`, `home-result-untick`, `home-result-accept`, `home-working` (1100 and 900 dark), `home-done-walk`, `home-walk-show`, `home-walk-later`, `home-closing` (1100 and 900 dark), `home-chat` (900, 1100, 1512), `home-chat-thinking`, `home-chat-writing`, `home-chat-pill`, `home-no-ai`, `home-no-ai-refusal`, `home-watch-look`, `home-watch-act`, `home-result-webkit`. They match element by element with the recorded differences: the eyebrow carries the daily line and the grade word is the data's; the shared folder row draws the high triangle (the catalogue's severity); the dev machine's browser permission line sits under the rows; the backup's pane step is a question card ("Yes, show me where" / "No, I'll get one later"); the strip's brand sits at x 86 for the traffic lights; the band's spiral is the rings glyph at 1x; the look card's headline shows a focus ring in headless Chrome because nothing was clicked before the programmatic focus.

Left for a real Mac: unchanged from the section above.

## The home, version 2, review fixes (2026-10-19)

The verified findings of the review over the home-v2 tree, fixed file by file with the tree green after each: `chat/controller.ts` (Try again on a failed batch runs the same ticks again; the walk filter is set only when the batch runs; What's next?, Where do I start? and What is urgent? land no second card while the walk's card is idle in the panel; the third-Later ask is not asked; a typed accept card's "No, keep asking" resumes the walk; the typed "do it for me" answers one zero-call line and scrolls the list), `chat/reduce.ts` (the free opening counts the locked rows; a valid key keeps the person's unticks; the closing lands as one body line), `chat/useChat.ts` and `chat/draft.ts` (the notification tap before the mount; the walk resumes after a detour; the permission step pinned by "Show me where" settles or is put off), `chat/chips.ts` (no What's next? while the walk card waits), `checkup/derive.ts` (the band's nothing line; the short no-fix title), `checkup/CheckUpPanel.tsx`, `PanelBand.tsx`, `DiagnosingBody.tsx`, `ResultRows.tsx`, `RecordRows.tsx` (the title takes focus after a pressed primary; one spinner; focus after a valid key; no severity mark on the plain rows), `chat/ChatScreen.tsx` (the hidden heading is an h2), `styles/panel.css` (the focus ring kept, the activity word's spaces, the duplicate `.panel-bar` block gone), `guided/copy.ts` (`CHAT.lines.ticked`, `tickedAlready`, `nextInPanel`, `BATCH.walkTitle`, `walkTitleOne`, the prompting full stop).

| check | result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | pass (src and qa) |
| `pnpm exec vitest run` (desktop) | 142 files, 1 709 tests, 16 skipped (the walk-through's); new cases in `useChat.recipe.test.tsx`, `useChat.test.tsx`, `state.test.ts`, `chips.test.ts`, `derive.test.ts`, `CheckUpPanel.test.tsx`, `copy.test.ts` |
| `qa/snap.ts --port 1604 --out qa/screenshots/home-v2 --only guided` (static build) | 90 shots, exit 0 |
| `qa/snap.ts --port 1604 --out qa/screenshots/home-v2 --only chat` (static build) | 356 shots, exit 0 (one harness pin re-targeted on the h2 heading) |

Read against the mocks: `home-diagnosing-prompting` (one spinner on Login items, the lead with its full stop), `home-working` (no severity mark on the batch rows, "Fixing 3 things · your password" with single spaces), `home-done-walk` (the plain record rows, the done chips without What's next?), `home-later-typed` ("2 need you." on one line with the walk lead under it), `home-closing` (the closing as one body line), `home-result-free` ("I found 8 things"), `home-chat-grouped` (the two typed forms each answered). Not run in this pass: `qa/axe.ts`, `qa/motion.ts`, `qa/webkit.ts`, the expert, ai, watch and accept walks (no file they read changed except the h2 heading, which the chat walk covers).

## The home, version 2: final check (2026-10-19)

The closing pass over the home-v2 tree after the review fixes (TASKS row 44): the whole tree typechecked and tested, the Rust side checked as it stands (session A's password rule, untouched here), the desktop bundle built, and the whole harness walk on one static demo build (port 1605) with the accessibility, motion, WebKit and contrast scripts after it. No source file changed in this pass.

| check | result |
|---|---|
| `pnpm -r typecheck` | pass (core; desktop src and qa) |
| `pnpm -r test` | core 93 files, 1 063 tests; desktop 142 files, 1 709 tests, 16 skipped (the walk-through's) |
| `cargo test` (`CARGO_TARGET_DIR=target-check`) | 584 passed, 0 failed, 11 ignored |
| `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | pass (the chunk-size notice on `main` and `components`, as before) |
| `qa/snap.ts --port 1605 --out qa/screenshots/home-v2` (the whole walk, one run) | 996 shots, exit 0, no warnings; 161 of them `home-*` |
| `qa/axe.ts --port 1605` | 206 violations, 0 serious or critical: `landmark-unique` 186, `page-has-heading-one` 20 (the baseline ids) |
| `qa/motion.ts --port 1605` | 17 ok (ring fill and replay, watch status, breathe, reading, msg-in, dots, caret, each in both modes, and the idle plan screen); six skipped with their reasons |
| `qa/webkit.ts --port 1605` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |
| `scripts/contrast.ts` | all pairs pass |

Shots: `apps/desktop/qa/screenshots/home-v2` (996, every group in one run). Mocks kept for the audit: `docs/mocks/home-v2/` (the final set) and `docs/mocks/home-v2-*` with `docs/drafts/` (the drafts).

Read against the mocks, light and dark: `home-result` at 900, 1100 and 1512 (six shots), `home-result-free` (1100 light, 900 dark), `home-ready`, `home-diagnosing` (light and dark), `home-working` (1100 light, 900 dark), `home-done-walk` (light and dark), `home-closing` (1100 light, 900 dark), `home-chat` at 1100 light, 900 dark and 1512 dark, `home-chat-writing`, `home-no-ai-refusal`, `home-watch-look`, `home-wide`. They match element by element. The differences are the ones recorded in the sections above and none is new: the eyebrow carries the daily line and the grade word is the data's ("At risk", "Poor"); the dev machine's browser permission line sits under the rows; the shared folder row draws the high triangle; the walk card draws one verb ("Stop sharing it") and no radio choices; the done chips read "Check again · What did you check?"; the ready and diagnosing turns sit above the "Today" divider in the log; the look card's headline shows a focus ring in headless Chrome.

Only a real Mac can verify: one administrator dialog for a full tick list and the walk after it (a batch over every batchable row, then the walk's cards, then a second batch within five minutes with no second dialog); the password asked once per app session across a check-up and Settings (the maintainer's complaint); the Full Disk Access line through the pane ("Show me where" opening the pane, the grant settling the step, the relaunch); a Claude turn beside the panel (the dots, the caret, Stop, the rows still while it streams); VoiceOver on the panel (the band's title as the one heading, the rows with their notes, the lock rows, the foot's primary once); the two masks in WKWebView; the sticky feet and the folded bar at 900x600 on a trackpad; the notification tap landing on the look card under the app's name.

## State of the tree, the v2 home (2026-10-19, early morning)

Run by the watch side on the settled tree after the chat side's "v2 landed" (HEAD 84be800 plus the chat side's uncommitted v2 files; the maintainer commits from the editor). Static demo build on port 1440; cargo under target-check.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean |
| core vitest | 93 files, 1063 passed |
| desktop vitest | 141 files passed, 1 failed under load (`App.test.ts` "Stop lands the stopped panel with Check again, and the gear comes back": "Unable to fire a click event"; passes alone, 29 of 29, a timing flake while the vite build and cargo ran beside it); 1708 passed, 16 skipped (the walk-through cases, until the deletions) |
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test` | lib 584 passed, 0 failed, 11 ignored; every integration target ok |
| `qa/snap.ts` (the whole walk) | 996 shots, exit 0, no layout warning; 38 `home-*` states |
| `qa/axe.ts` | 0 serious or critical; 206 moderate: 20 `page-has-heading-one` on the 320 px watch window (the baseline) and 186 `landmark-unique` on the home (66), chat (108), daily (10) and finding (2) shots, new with v2: two landmarks of the same role and name on one page (the check-up panel and the chat beside it); the chat side's |
| `qa/motion.ts` | 17 moments ok in both modes; `motion-horizon` skipped (the walk-through's end screen is unreachable since P0) |
| `qa/webkit.ts` | 2 shots, exit 0 |
| `scripts/contrast.ts` | all pairs pass (CONTRAST.md regenerated with the v2 tokens) |

Seen on the shots: `home-ready` is the first screen with one sentence, "Check my Mac" and "About a minute. You can stop at any time." beside the chat's greeting and two chips; `home-result` is "8 things to fix. Your Mac: At risk." with the ring, the urgent line, one severity-ordered tick list (the pane rows read "I'll show you where", the share "needs a choice"), the Full Disk Access line with "Show me where", "macOS asks for your password once. I never see it.", "Fix these for me" and "Details", three chips in the chat; `home-chat` shows a typed question answered with a card in the chat while the panel stays; `home-done-walk` reads "Done. 4 things fixed." with the progress bar, the four done rows and the first follow-up card ("1 of 4 · needs a choice", "Stop sharing it", "Do this later").

Left: the `landmark-unique` moderates (give the two landmarks distinct accessible names); the deletions pass (DESIGN-SIMPLE section 7); the readme's "The check-up" and "Your AI" paragraphs; the maintainer's real-Mac checks (one ask per session, the quiet notification, the export, the new home on the live app).


## The deletions (2026-10-19)

The deletions pass of DESIGN-SIMPLE section 7 over the v2 home (TASKS row 40): the walk-through code under `apps/desktop/src/guided/` (the welcome, since, plan, step, paywall and end screens, `StepLine`, `WatchStrip`, `primary.ts`, `actions.ts`) and `chat/routes.ts` with their tests, `useGuided.steps.test.ts` and its 16 skipped cases; `GuidedPhase` down to five kinds, `GuidedController` to `{ phase, start, chat }`, `ChatBridge` without `resumed`, `stepByStep`, `leaveChat`, `toChat` and `snoozePaywall`; the `guided` and `chat` route aliases; `paywallSnoozedUntil` and `aiLastAvailable` in `packages/core/src/guided/memory.ts`; the section 9 copy blocks. Two fixes rode along. The typed "do it for me" answer carries the label `result`, so the chips under it read "What's next?" and "Check again" (licensed). Every headline-less app exchange in the log is named from its first body line (`chat/ChatTranscript.tsx` `exchangeHeadline`), so the `section.chat-exchange` regions no longer all read "Talos Labs"; the panel ("Your check-up") and the chat pane ("Ask Talos") already had distinct names. No shot was removed: the walk-through shots were already gone from `qa/harness.ts`, `qa/motion.ts` and `qa/webkit.ts`.

One drawn change, on the unlicensed path only: no lock card lands in the log after the last free step settles (the `lock_shown` dispatch in `controller.ts` `afterSettle` is gone and the `lock` kind draws a headline only). The result card's lock rows, "5 more in the full version" and Unlock carry the lock, as `home-result-free` shows. the maintainer should confirm it.

Run on the settled tree (HEAD c7764f9, the deletions committed with it) and a static demo build on port 1606.

| check | result |
|---|---|
| `pnpm -r typecheck` | pass (core; desktop src and qa) |
| `pnpm --filter @talos/core test` | 93 files, 1 058 tests (1 063 before: the `aiLastAvailable` and paywall snooze cases went) |
| desktop `vitest run` | 130 files, 1 625 tests, none skipped (142 files, 1 709 tests and 16 skipped before) |
| `qa/snap.ts --port 1606 --only guided` | 90 shots, exit 0, no warnings |
| `qa/snap.ts --port 1606 --only chat` | 356 shots, exit 0, no warnings |
| `qa/axe.ts --port 1606` (the whole walk, guided and chat included) | 22 violations, 0 serious or critical: `page-has-heading-one` 20 (the 320 px watch window, the baseline) and `landmark-unique` 2, against 206 and 186 before |
| `qa/motion.ts --port 1606` | 17 ok in both modes; four skipped with their reasons (`motion-done-disc`, `motion-cue-bar`, `motion-cue-bar-act`, `motion-fixed-count`); the `motion-press` and `motion-horizon` skip rows are gone |
| `qa/webkit.ts --port 1606` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |

The two `landmark-unique` findings left are on `home-chat-grouped`, light and dark: the shot types "do it for me" twice, so two person exchanges are both named "You asked do it for me". A person exchange is named from what was typed, so two equal sentences share a name; it is not the bug this pass fixed.

Seen on the shots: `home-result-free` at 1100 light reads as before, the three free rows ticked, the five lock rows, "5 more in the full version. Unlock", the permission line, the password line, "Fix these for me" and Details, and the three chips beside it.

Not run in this pass: the expert, ai, watch, accept and daily walks of `qa/snap.ts` (axe walked them all and found nothing new), `scripts/contrast.ts` (no token changed), cargo (no Rust file changed).

### The deletions: integration (2026-10-19)

The settled tree after the three stages, with a static demo build on port 1610.

| check | result |
|---|---|
| `pnpm -r typecheck` | pass (core; desktop src and qa) |
| `pnpm -r test` | core 93 files, 1 058 tests; desktop 130 files, 1 626 tests, none skipped |
| `qa/snap.ts --port 1610 --out qa/screenshots/deletions` (the whole walk) | 996 shots, no warnings |
| `qa/axe.ts --port 1610` | 20 violations, 0 serious or critical, all `page-has-heading-one` on the 320 px watch window (the baseline); `landmark-unique` 0 (2 before this step) |
| `qa/motion.ts --port 1610` | 16 ok (eight moments in both modes) and the idle home; four skipped with their reasons |
| `qa/webkit.ts --port 1610` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |

The last two `landmark-unique` findings are fixed: when the same words are typed twice, the second exchange is named with its count ("You asked do it for me (2)"). `ChatTranscript.tsx` counts the names, `ChatExchange.tsx` exports `exchangeName` and takes the label, and `ChatTranscript.test.tsx` pins the case. Nothing drawn changed.

Docs and qa notes brought in line: `qa/README.md` drops the shots and motion rows of the walk-through, the old chat opening and the watch window rows section 7 retired; `docs/LICENSING.md` describes the result card's lock rows in place of the paywall step; `docs/DEVELOPMENT.md` no longer names the welcome and end screens. `lock-licence-pasted` and `explain-free` are still in the expert walk: section 7 lists them, but they show the finding page's lock and the free explanation, which this pass did not remove.

### The deletions: review fixes (2026-10-19)

Fixes after the review of the deletions pass, on the working tree.

- A free check-up no longer counts the paywall step as one more open item. `buildChatBridge` leaves the paywall step out of `undone()`, because the locked rows count through `plan.locked`; `controller.ts` drops its own paywall filter. The panel's closing title, the folded bar and the chat's closing line all add `undone().length` and `plan.locked.length`, so they agree with the closing rows again, and "What's next?" is no longer offered with nothing free left. Pinned in `useGuided.chat.test.ts` (unlicensed dev machine after the free fix: the open count equals the still-open rows).
- The dead lock card path went: the `lock_shown` and `lock_dismissed` actions, `ChatState.lockShown`, the reducer cases and resets, `lockCard()` and their test lines. The `lock` kind and its switch arms stay for one version, as section 7 says.
- `guided/core.ts` lost `ofFloor`, `currentStep` and `stillFailing`; `releaseAskedAgain` in `landing.ts` returns the kept steps only.
- `lock-licence-pasted` and `explain-free` stay in the expert walk against section 7, as decided: they cover the finding page's licence field and the free explanation on a locked finding, both still live. `qa/README.md` drops them from the "Removed with the course correction" list (the list in "The deletions" above names them by mistake) and gets back `chat-limit-notice`, `chat-signed-out-notice`, `chat-did-not-answer` and `chat-too-long` in the Model turns row.
- Docs: TASKS row 40, the DESIGN-HOME-V2 As built note, DEVELOPMENT.md "The guided plan", LICENSING.md (the Settings licence line, the free AI list) and the readme's "Your AI" chips.
- Deferred to session A: `CHECKUP_SETTINGS` (`apps/desktop/src/app/labels.ts`, A's settings region, DESIGN-SIMPLE section 7 Settings row) has no reader and goes in A's next labels.ts edit. The mention in docs/design/DESIGN-CHAT.md can go with it.

| check | result |
|---|---|
| `pnpm -r typecheck` | pass |
| desktop `vitest run` | 130 files, 1 627 tests, none skipped (one added) |
| `qa/snap.ts --port 1620 --only guided` | 90 shots, exit 0 |
| `qa/snap.ts --port 1620 --only chat` | 356 shots, exit 0 |

Not run: the expert, ai, watch, accept and daily walks, axe, motion and webkit (no markup changed).

### The deletions: final check (2026-10-19)

The closing pass over the deletions tree after the review fixes (TASKS row 40): the whole tree typechecked and tested, the Rust side checked as it stands (no Rust file changed in this pass), the desktop bundle built, and the whole harness walk on one static demo build (port 1611) with the accessibility, motion, WebKit and contrast scripts after it. No source file changed in this check.

| check | result |
|---|---|
| `pnpm -r typecheck` | pass (core; desktop src and qa) |
| `pnpm -r test` | core 93 files, 1 058 tests; desktop 130 files, 1 627 tests, none skipped |
| `cargo test` (`CARGO_TARGET_DIR=target-check`) | lib 584 passed, 0 failed, 11 ignored; every integration target ok (38 passed, 2 ignored) |
| `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | pass (the chunk-size notice on `main` and `components`, as before) |
| `qa/snap.ts --port 1611 --out qa/screenshots/deletions-final` (the whole walk, one run) | 996 shots, exit 0, no warnings |
| `qa/axe.ts --port 1611` | 20 violations, 0 serious or critical, all `page-has-heading-one` on the 320 px watch window (the baseline); `landmark-unique` 0 |
| `qa/motion.ts --port 1611` | 17 ok (eight moments in both modes and the idle home); four skipped with their reasons (`motion-done-disc`, `motion-cue-bar`, `motion-cue-bar-act`, `motion-fixed-count`) |
| `qa/webkit.ts --port 1611 --out qa/screenshots/deletions-final-webkit` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |
| `scripts/contrast.ts` | all pairs pass; `src/styles/CONTRAST.md` rewritten with no change |

Before and after the deletions pass (before is "The home, version 2: final check"):

| | before | after |
|---|---|---|
| core vitest | 93 files, 1 063 tests | 93 files, 1 058 tests |
| desktop vitest | 142 files, 1 709 tests, 16 skipped | 130 files, 1 627 tests, none skipped |
| cargo test (lib) | 584 passed, 11 ignored | 584 passed, 11 ignored |
| harness shots (whole walk) | 996 | 996 (the walk-through shots had already left the harness) |
| axe | 206 (186 `landmark-unique`, 20 baseline) | 20 (the baseline) |
| motion | 17 ok, six skipped | 17 ok, four skipped |

Seen on the shots: `home-result-free` at 1100 light reads as in the sections above, the three free rows ticked, the five lock rows, "5 more in the full version. Unlock", the browser permission line, the password line, "Fix these for me" and Details, and the three chips in the chat beside it.

Shots: `apps/desktop/qa/screenshots/deletions-final` (996) and `apps/desktop/qa/screenshots/deletions-final-webkit` (2).

Only a real Mac can verify: one administrator dialog for a full tick list and the walk after it; the password asked once per app session across a check-up and Settings; the Full Disk Access line through the pane (the grant settling the step, the relaunch); a Claude turn beside the panel (the dots, the caret, Stop, the rows still while it streams); VoiceOver on the two regions, now named "Your check-up" and "Ask Talos", and on the named chat exchanges; an unlicensed check-up on the live app, where no lock card lands after the last free step and the closing count matches the still-open rows plus the locked ones; the two masks in WKWebView; the sticky feet and the folded bar at 900x600 on a trackpad; the notification tap landing on the look card.

Left: `CHECKUP_SETTINGS` in `apps/desktop/src/app/labels.ts` for session A's next labels.ts edit; the maintainer's confirmation of the dropped lock card on the unlicensed path.

## State of the tree after the deletions (2026-10-19, morning)

Run by the watch side on the settled tree after the chat side's "deletions landed" and the two dead strings removed (HEAD e73382a plus 2 uncommitted paths of the chat side; the maintainer commits from the editor). Static demo build on port 1441; cargo under target-check.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean |
| core vitest | 93 files, 1058 passed |
| desktop vitest | 130 files, 1627 passed, none skipped, no flake |
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test` | lib 584 passed, 0 failed, 11 ignored; all 18 integration targets ok |
| `qa/snap.ts` (the whole walk) | 996 shots, exit 0, no layout warning |
| `qa/axe.ts` | 20 moderate, 0 serious or critical: all `page-has-heading-one` on the 320 px watch window, the baseline; `landmark-unique` 186 to 0 (the panel is "Your check-up", the chat "Ask Talos") |
| `qa/motion.ts` | 17 moments ok in both modes; `motion-fixed-count` skipped (the panel's counts are frozen CountUp figures under pace=0; the ring moments cover the count-up) |
| `qa/webkit.ts` | 2 shots, exit 0 |

Seen on the shots: `home-result-dark-1100` is the same card in the dark scheme, every row readable, the primary in the light clay of dark mode; `home-result-free-light-900` is the unlicensed card at the minimum window: the three free rows ticked, five plain rows with a lock glyph, "5 more in the full version. Unlock", the Full Disk Access line, "macOS asks for your password once. I never see it.", "Fix these for me" and "Details" on one row.

Nothing is left open in either lane. What only the maintainer can check on a real Mac: the one password ask per session (and the second ask after five minutes); the quiet notification on worth a look and its tap opening the watch card; the login item written by the watch switch; the journal export; the new home on the live app.


## V1, chat lane, track chat1: C1, C2, C4 to C8 (2026-10-20)

The code for C1, C2, C4, C5, C6, C7 and C8 is in 9196f0b with its tests. This pass checked it against the brief, made the tests green on the tree as it stands, and ran the chat walk on a static demo build (port 1630).

| check | result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | clean |
| desktop vitest | 134 files, 1683 passed |
| `qa/snap.ts --only chat` | 356 shots, exit 0, no layout warning (`qa/screenshots/v1-chat1`) |

As built:
- C1: `chat/ChatLive.tsx` calls useChat once above the routes; `App.tsx` gives every route the same provider stack, so a turn streams on while Settings or the Overview is open. The act-now card, the notification tap and the walk wait for the home; a round still rates while the person is away. Harness `chat-details-round-trip`: the reply is whole after Settings and Back, no stopped line, one call.
- C2: a model reply naming a passing rule for Details or Explain draws no card (`controller.ts`); a details card already on screen whose rule passes later reads "That one is done." instead of the why. The catalogue title is not used: several carry guided banned words.
- C4: a bare "remind me on Sunday" puts off the one open card when there is exactly one, else answers `CHAT.remindWhich`, at zero calls.
- C5: a round rated look lands the look card (Show me, I know, leave it). Harness `chat-investigate-done`.
- C6: a rule already explained mounts open with its text; the pressed headline reads at weight 600 with no underline (harness probe in `home-result`).
- C7: Disconnect, the AI switch off and the provider switch each clear the readings once and end the chat process (`app/App.test.ts`).
- C8: HomeChat is gone; the tests render through `renderChat` in `chat/testing.ts`.

Fixed in this pass:
- `app/App.test.ts`: the Overview helpers waited on the "Next three fixes" heading, which the watch side's uncommitted Overview replaced with the tally's To fix. They now wait on `.screen.overview`; the boot test compares the Overview's To fix with the panel's rows as a set; the focus test reads the first card's own title. The Stop test's fake collect now rejects after 400 ms instead of 50 ms, which was flaky under the full suite.
- `qa/harness.ts` `home-done-partial`: the demo's partial batch fixes one item since 101be00, so the title is "Done. 1 thing fixed."
- `styles/chat.css`: a round's grey reason line ran 32 px past the chat column at 1100; it now ends at its row's edge.

Open: the Overview's To fix and the panel list the same items in different orders on the dev-machine fixture (Overview 002, 001, 010, 003, 011, 022, 026, 032; panel 001, 002, 010, 022, 026, 032, 003, 011). Rule (3) of the counts pass wants plan order on both; the panel side is chat2 (N2), the Overview the watch side.


## V1, chat lane, track chat2: C3, C9, C10, C11, C12 (2026-10-20)

The code for the five items was already in the working tree from an earlier run, uncommitted. This pass checked each against the brief, fixed what failed, and ran the chat walk on a static demo build (port 1640).

| check | result |
|---|---|
| `pnpm --filter @talos/desktop typecheck`, `pnpm --filter @talos/core typecheck` | clean |
| desktop vitest | 137 files, 1719 passed |
| core vitest | 1099 passed |
| `pnpm --filter @talos/core fixtures:emit` | no fixture changed: `explainer-schemas.json` already matched the 300 cap |
| `cargo test --test explainer_schemas_contract`, `cargo test --lib ai::schemas` (CARGO_TARGET_DIR=target-check) | 1 and 3 passed |
| `qa/snap.ts --only chat` | 356 shots, exit 0, no layout warning |
| `qa/snap.ts --only guided` | stops in walkDaily on the watch side's daily clause ("The watch flagged one thing." against the harness's "One thing to look at."); the shots before it pass |

As built:
- C3: `scan/useScan.ts` `withPersonRequest` chains person requests one at a time for every provider but Claude's plan, which keeps its Rust queue. The busy count goes up before the wait, so no brief starts while a request is queued. An explanation or chat turn stopped while queued settles as cancelled with no port call.
- C9: the checkup summary schema is 300 characters in `ai/schemas.rs` (doc comment, const, test) and `explainer/schemas.ts`, matching `CHECKUP_LIMITS.maxSummaryChars`.
- C10: `scan/machine.ts` `survivingPriority` keeps the model's order and reasons for rules the re-read sections do not touch, then the other fail and review findings in report order; null when no model id survives. Recheck, fix, batch and the away watch carry it.
- C11: `guided/ExplainPanel.tsx` draws what could happen under the why, from the finished explanation only.
- C12: `checkup/RecipeJson.tsx`, Developer mode only: "What will run, as JSON" opens the recipe document read-only with one Copy button. It sits in the panel's result body under the rows and under a recipe card in the chat, not in the fix sheet that DESIGN-ITERATION-5 line 491 names, because the fix sheet is not drawn on the home.

Fixed in this pass:
- `scan/useFix.test.ts`: the fix_done order test read `fixing.result` off the union type and failed tsc.
- `checkup/RecipeJson.tsx`: the block used CopyButton, whose status span made a second live region on the home with Developer mode on (harness `chat-dev-calls`: "expected one live region, found 2"). The block now draws its own Copy button whose name turns to "Copied", and the panel test asserts it adds no live region.

## V1, watch lane: the last fixes, the removal and one count (2026-10-20)

Run by the watch side on HEAD d52304d. The static demo build was made after that commit and served on port 1441; cargo ran under target-check. The chat side's builder was editing `src/chat/**`, `src/checkup/**`, `src/scan/**`, `guided/copy.ts` and `app/labels.ts` during the run, so the unit suites were read twice: whole, and on this lane's folders.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean |
| core vitest | 94 files, 1099 passed |
| desktop vitest, this lane's folders (screens, components, adapters, watch, daily, journal, guided/fishy, gate) | 70 files, 771 passed after the week screen's Back pin (4b12023) |
| desktop vitest, whole | 30 failed in the chat side's in-flight files (CheckUpPanel, ChatCard, ChatApp, useChat, reduce, panelViewOf, the copy pins, App); none in this lane |
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test --no-fail-fast` | lib 645 passed, 13 ignored; all 19 integration targets ok, `tests/fix_no_disk.rs` new. Two `ai::engine_tests` failed once under the parallel suite and passed three runs out of three alone: a timing flake |
| `qa/snap.ts`, walk by walk | expert 233, ai 124, watch 173, accept 20, chat 356, daily 61, guided 90: 1057 shots, every walk exit 0, no layout warning |
| `qa/axe.ts` | 0 violations at any level (the 20 moderate `page-has-heading-one` of the watch window are gone with its hidden h1) |
| `qa/motion.ts` | every moment measured; `motion-cue-bar`, `motion-cue-bar-act` and `motion-fixed-count` skipped with their logged reasons |
| `qa/webkit.ts` | 2 shots, exit 0 |

The first whole-walk run stopped after 257 shots at `qa/harness.ts:910`, which waited for the old disk headline; the chat side re-pinned it and line 3838 of `walkDaily`. The walks above ran after both.

What this round built, all in this lane: TL-MAC-017 at 15 characters, expert only (54d89a8, docs/archive/DESIGN-FIX-017.md section 12); "Remove Talos from this Mac" in Settings, Privacy, the dead autostart commands removed, the third-party notices in About (54d89a8); To fix and Set aside on the Overview and Findings, the daily open line on the tally (277f02d, fbd653b); the 022 verb "Ask for a password" (90ba4ab); the fix sheet's done line without "+N points" (d52304d).

What only the maintainer can check on a real Mac: DESIGN-FIX-017 section 9 for 017 (the socket on root pwpolicy's stdin first); the 024 and 025 checks of DESIGN-ITERATION-5 section 8; the removal on a Mac with the watch on and an AI connected, then a fresh install; the third-party notices sheet in the bundled app.

## V1, chat lane, chat3: one count and the navigation (2026-10-20)

Run by the chat side after chat1 and chat2, on HEAD d52304d plus the working tree. Static demo build at /tmp/talos-demo-dist-v1, served on port 1633; the preview was stopped afterwards.

| check | result |
|---|---|
| `pnpm --filter @talos/desktop typecheck` | clean |
| desktop vitest, whole | 138 files, 1746 tests: 1745 passed. `screens/RemoveTalos.test.tsx` failed once on a focus check under full-suite load and passed 7 of 7 alone (watch side's file) |
| `qa/snap.ts --only chat` | 356 shots, exit 0, no layout warning |
| `qa/snap.ts --only guided` | the HOME region passes (57 shots, `finding-back-from-overview` included); the walk stops in `walkDaily` at `harness.ts:3878`, which waits for the heading "Overview" that is now "Full check-up" |

As built:
- One tally behind every count: `checkup/tally.ts` `liveTally` rebuilds the plan from the live report and memory with the landing's frozen free set, moves this check-up's left-alone rules to leftAlone, and keeps toFix to the panel's own rows (`listedOf`), so a rule that starts failing after the landing is not counted where it is not drawn. `chatTally` feeds the panel, the folded bar and the chat's closing line; `usePanelTally` and `checkup/usePanelExtra.ts` give the panel and Home one PanelExtra. The bridge gained `memory()`, so the closing reads a put-off written in the same tick.
- The band's count is `tally.toFix.length`, and the rows drawn are the same ids in the same order. A row put off or left alone since the landing leaves the list and the count.
- The band's aside under the title: "It can't go past {grade} while {headline}." when a set-aside critical holds the cap, else "{n} more you put off or left still count in the grade." It is a link to the Full check-up and scrolls to `#set-aside` two frames later.
- The closing counts items: toFix less what was fixed or settled this check-up, a batch of four as four, never the permission step. "All done for now. {n} put off for later." when nothing is open but some were put off. `checkup/rows.ts` `closingTitle` is the one form for the band and `chat/controller.ts` close().
- The folded bar uses the band's count, locked rows included, with "1 thing to fix · {grade}" and "Nothing to fix · {grade}".
- The opening's tick line names the panel's primary for the same rows and licence; without a result card there is no list and no tick line.
- The eyebrow reads "Today:" before the daily line; "Your check-up ·" stays only before the since line.
- The done band counts down: 3, 2, 1 "left with you".
- Navigation: the panel foot and the result card link read "Full check-up"; the Overview route's title and Back label are "Full check-up", a finding's Back label "The issue". Back shows its label beside the chevron in both shells. watch:open chat, watch and home land the home as the only route, so no stale Back. The gear is hidden on Connect and the fishy flow and drawn on "What I watch". The Full Disk Access way out reads "Open Full Disk Access", the walk and log cards' pane link "See if it worked", the refusal's link "Talos Labs settings". `.guided-link` is the accent with a permanent underline everywhere (guided.css); the chat and panel overrides no longer set colour or underline.
- The act card drops "See what to do" once the watch memory's `fishyRanAt` is at or after the card's `noticedAt`.

the maintainer's state (fresh-install, licensed, 001 and 002 put off, 003 left by choice) reads 1 everywhere: the band "1 thing to fix", the folded bar, the opening "I found 1 thing.", and the closing; pinned in `checkup/tally.test.ts` and `guided/screens/Home.test.tsx`.

Harness lines re-pinned: `openOverview` (the P0 helper, lines 175 and 176), `finding-back-from-overview` in the HOME region, the chat region's foot link, the walk card's link, the refusal link and the eyebrow; `home-watch-look` now asserts no Back after the notification tap. Lines that still wait for the heading "Overview", in other regions: 645 (expert, wide window), 1207 (ai), 3878 and 3894 (daily).

## V1 finalise: integration (2026-10-20)

Run after the chat lane's tracks (tally, chat1, chat2, chat3, docs, release, site, research), on HEAD 0fbffa4 plus the working tree. Static demo build at /tmp/talos-demo-dist-v1, served on port 1631; the preview was stopped afterwards and the port is free.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean, core and desktop (the qa tsconfig included) |
| `pnpm -r test` | core 94 files, 1099 passed; desktop 138 files, 1746 passed |
| `qa/snap.ts --port 1631 --out qa/screenshots/v1-final`, every walk | 996 shots, exit 0, no layout warning (chat 216, home 161, guided 160, fix 80, settings 76, overview 72, daily 61, the rest under 50 each) |
| `qa/axe.ts --port 1631` | 0 violations, 0 serious or critical |
| `qa/motion.ts --port 1631` | every moment measured in both modes; `motion-done-disc`, `motion-cue-bar`, `motion-cue-bar-act` and `motion-fixed-count` skipped with their logged reasons |
| `qa/webkit.ts --port 1631` | 2 shots, exit 0 |
| site: `pnpm --filter @ventures/taloslabs-site build` in aboxho | green, the dist check included, twice (before and after the download page's removal block) |
| `ruby -ryaml` over `.github/workflows/*.yml` | ci.yml: check, versions, killswitch on push and pull_request; release.yml: release on push and workflow_dispatch; every step has `run` or `uses` |
| `node scripts/check-versions.mjs` | "versions agree: 0.1.0 (tauri.conf.json: ../package.json)"; with `GITHUB_REF=refs/tags/v9.9.9` it exits 1 |
| `CARGO_TARGET_DIR=target-check node scripts/third-party-notices.mjs` | 294 components, 186 distinct texts; the only change was the generated date, so the committed file was put back |

Fixed in this pass:
- The rename of the Overview route to "Full check-up" (N9) left four waits on the heading "Overview" in `qa/harness.ts` (lines 645, 1207, 3878 and 3894) and two clicks on the old "Details" link in `qa/motion.ts` (lines 107 and 257). All six now use "Full check-up"; the comments at `harness.ts:278` and `motion.ts:103` follow. With them the whole walk runs to the end.
- docs/design/DESIGN-AI-PRESENCE.md: the guided half of moments 5 and 6 now reads as built (survivingPriority on every recheck path; whatCouldHappen under the why), where the docs track had recorded it as pending.
- The site's download page gained "Remove Talos Labs", pointing at Settings, Privacy, "Remove Talos from this Mac", now that the watch lane built the row (54d89a8).

Read on screen: the home result and the Full check-up agree on dev-machine (8 to fix, 2 set aside on both, the aside line under the band title links to the Set aside card); the free result draws 3 ticked rows and 5 locked under the same count of 8; the finding's Back reads "Home" from the Full check-up and "Full check-up" from a finding.

Site claims checked against the app once more: 36 rule files and the per-area counts; the put-off week (`daysAfter(now, 7)` in `guided/chat-bridge.ts`); the watch intervals 15, 60 and 240 minutes (`screens/WatchSection.tsx`); one look notification a day (`src-tauri/src/watch/notify.rs`, `DAY_MS`); three free fixes plus every review finding (`license/entitled.ts`); the figure's strings against `RESULT` and `CHAT.lines` in `guided/copy.ts`; the removal row's wording against `screens/RemoveTalos.tsx`; the journal's export and clear in Settings.

## V1 finalise: review fixes (2026-10-20)

The verified review findings over the V1 pass, fixed in the working tree. Not committed.

- One count, kept whole: `liveTally` no longer filters `toFix` to the result card's ids, so a rule that starts failing after the landing stays in `toFix` and the Full check-up shows it. The panel draws it as an added row with no tick (`withAddedRows` in `checkup/rows.ts`). `checkup/tally.test.ts` checks that `toFix` plus every set-aside group equals `failing` after such a recheck.
- The band's aside draws the set-aside count and then the cap line. The words changed to "{n} more not on this list still count in the grade.", because the leftAlone and technical groups hold rules the person never touched. the maintainer's state is pinned as "4 more not on this list still count in the grade. It can't go past Poor while your disk is not locked."
- An act card landed by the model's investigate intent is seeded with `noticedAt`, so it stops offering "See what to do" once the fishy flow has run (`chat/controller.ts`, pinned in `useChat.test.tsx`).
- `release.yml`: the actions are pinned to commit SHAs, checkout keeps no credentials, the Rust cache is gone, `TAURI_BUNDLER_DMG_IGNORE_CI` keeps the DMG layout, and the bundle may hold only the app executable and `talos-ai`.
- `scripts/third-party-notices.mjs` writes no date and falls back to the standard licence text (MIT, BSD-3-Clause, Zlib, or a copy of MPL-2.0 or Apache-2.0 from another package) for the 24 packages that ship no licence file. Two runs give the same file.
- Docs: RELEASE.md (the download/* exclude, the upload command, the notices diff, the DMG layout check), SIGNING.md (the root package.json, the CI DMG layout), LICENSE.md, DESIGN-ADMIN-HELPER.md (citations by name), TASKS.md (rows 25, 30, 34, 41, 46 and "Not yet verified"), readme.md (what is sent, the journal, the badge, the 017 and 024 wording), SECURITY-MODEL.md (the About you form), DESIGN-CHAT.md (the lock card superseded, C1), DESIGN-AI-PRESENCE.md, DESIGN-HOME-V2.md (the V1 count rule as built), DESIGN-SIMPLE.md.
- Site: privacy gains the legal basis, retention, processors and the right to complain, and is marked a draft; terms and buy carry the VAT owner decision; download says moved-aside start-up files stay.

Gates: `pnpm --filter @talos/desktop typecheck`, desktop vitest 1748 tests, `pnpm --filter @ventures/taloslabs-site build` from aboxho.

## V1 finalise: final check (2026-10-20)

Run on HEAD ba34089 plus the working tree; the watch side committed a8833c9 (the dev tools as cargo examples) during the run, and the Rust checks below ran on that content. Static demo build at /tmp/talos-demo-dist-v1, served on port 1632; the preview was stopped afterwards and the port is free. No source file changed in this check.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean, core and desktop (the qa tsconfig included) |
| `pnpm -r test` | core 94 files, 1099 passed; desktop 138 files, 1748 passed |
| `CARGO_TARGET_DIR=target-check cargo test` | 690 passed, 0 failed, 15 ignored, 18 suites. The first run failed on `src/bin/talos-*.rs` missing while the watch side moved them to `examples/`; the run after the move (a8833c9) is green |
| `CARGO_TARGET_DIR=target-check cargo clippy --all-targets -- -D warnings` | clean |
| `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | built; the usual chunk-size warning for `main` and `components` |
| `qa/snap.ts --port 1632 --out qa/screenshots/v1-final-check`, every walk | 996 shots, exit 0, no layout warning |
| `qa/axe.ts --port 1632` | 0 violations, 0 serious or critical |
| `qa/motion.ts --port 1632` | every moment measured in both modes; `motion-done-disc`, `motion-cue-bar`, `motion-cue-bar-act` and `motion-fixed-count` skipped with their logged reasons |
| `qa/webkit.ts --port 1632` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |
| `scripts/contrast.ts` | all pairs pass; `src/styles/CONTRAST.md` unchanged |
| site: `pnpm --filter @ventures/taloslabs-site build` in aboxho | green, the dist check included |
| `node scripts/check-versions.mjs` | "versions agree: 0.1.0 (tauri.conf.json: ../package.json)"; with `GITHUB_REF=refs/tags/v9.9.9` it exits 1 |
| `ruby -ryaml` over `.github/workflows/*.yml` | ci.yml: check, versions, killswitch on push and pull_request; release.yml: release on push and workflow_dispatch; every step has `run` or `uses` |
| `CARGO_TARGET_DIR=target-check node scripts/third-party-notices.mjs` | 294 components, 206 distinct texts; byte-identical to the file in the tree |

With a8833c9 the bundle holds only the app and `talos-ai`, so the `release.yml` guard on `Contents/MacOS` no longer blocks a release. The release workflow has never run; the first tag is its first test.

What only a real Mac can verify:
- C1: stream a chat answer, open Settings, come back. The whole reply is there with no "Stopped when you left." line.
- C3, with ChatGPT connected: tap Explain while a chat answer streams. The explanation starts after the answer ends, with no "busy" failure.
- The count rule, with three items put off or left: the band, the folded bar at 900 px, the chat opening and the closing read the same number; the aside line lands on the Full check-up's Set aside card.
- Tap a watch notification while the Full check-up is open: the home shows no Back.
- Row 40: after the free steps, no lock card lands in the chat log.
- On a signed and notarised build: Gatekeeper opens the DMG and the app with no warning; the password is asked once per app session; DESIGN-FIX-017 section 9; the 024 and 025 checks of DESIGN-ITERATION-5 section 8; the probes that read `unsigned_build` in the demo; Remove Talos from this Mac with the watch on and an AI connected, then a fresh install; the third-party notices sheet in the bundled app; how often a second password dialog appears (the input to the admin helper decision).

Owner-only, in the order to do them:
1. Back up `~/.talos/signing.key`. It is the only copy of the licence signing key.
2. Commit the working tree by file, not by folder: both sessions' work shares folders. The chat lane's files are listed in the chat1, chat2, chat3, integration and review-fix sections above.
3. Run the real-Mac checks above that need no signed build (C1, C3, the count rule, the notification Back, row 40).
4. Decide the product terms: what the key does after its year (day 366, docs/LICENSING.md line 3), seats and devices per key, the voluntary refund period (refund.html proposes [14] days), cancelling a key for a reversed payment or a public share, VAT-inclusive pricing, the shop records retention years on privacy.html. Then make buy, faq, terms, refund and LICENSE.md agree.
5. Decide the distribution channel (docs/DISTRIBUTION.md recommends direct download: Developer ID, a notarised DMG on taloslabs.si/download, Creem), and whether to add a Homebrew tap or Setapp.
6. Decide the two legal questions in docs/DISTRIBUTION.md: the CIS name and content in a paid closed-source app (join SecureSuite as a vendor, drop the name and credit the NIST mSCP, or ask CIS Legal first), and Sign in with ChatGPT (fill in OpenAI's interest form; whether the first release is built with `TALOS_CHATGPT_OFF` until OpenAI answers). Read the CIS membership agreement and the SIWC terms in a browser.
7. Fill [SELLER LEGAL NAME], [ADDRESS], [CONTACT EMAIL], [COUNTRY], [VENUE] and [DATE] on LICENSE.md, privacy.html, terms.html and refund.html, and have a lawyer review LICENSE.md, terms, refund and both legal questions. None of the drafts is legal advice.
8. Enrol in the Apple Developer Program, create the Developer ID Application certificate and export the .p12 (docs/RELEASE.md, Once 1 to 3).
9. Pick a notarisation route and add the repository secrets: APPLE_CERTIFICATE, APPLE_CERTIFICATE_PASSWORD, APPLE_SIGNING_IDENTITY, then either APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_PRIVATE_KEY, or APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID.
10. Finish the aboxho go-live list (aboxho docs/taloslabs-go-live.md): Creem products and webhook, the SSM key, DKIM, SES production access, the mailbox. Confirm Creem's checkout collects the request for immediate delivery and the acknowledgement of losing the 14-day withdrawal right (Directive 2011/83/EU Art. 16(m)), and that the key email confirms it.
11. For each release: choose ChatGPT on or off (the repository variable `TALOS_RELEASE_CHATGPT_<version with underscores>` before the tag, or the manual dispatch input); paste revoked.ts from the admin panel; set the version in apps/desktop/package.json, the root package.json and Cargo.toml; date the CHANGELOG entry (1.0.0 is the proposal); push the tag.
12. Review the draft GitHub release: the revoked count, the ChatGPT choice, the spctl and codesign output. Publish it by hand.
13. Run the signed-build checks above on a real Mac.
14. Upload the DMG to taloslabs.si/download/<version>/. Replace REPLACE_ME in download.html and prod_REPLACE_ME in buy.html, strip the [OWNER DECISION] comments, check the site deploy (BucketDeployment prune: true) keeps the DMG, then commit and deploy the site from aboxho.
15. Review docs/archive/DESIGN-ADMIN-HELPER.md after measuring the second password dialog on a signed build: build the helper or reorder the walk inside the five minutes; if built, decide the per-fix macOS dialog, Touch ID per fix, the phase 1 scope and whether the seven days count from last use or from approval.

## The honest home, chat side (2026-10-20)

the maintainer's live-build report of 2026-10-20 (TASKS row 48): six failing items, all set aside, under "Nothing to fix. Your Mac: Poor.", "Today: Calm." and "6 more not on this list still count in the grade.", with no list drawn. This section was written by the docs part of the pass, before the code parts landed in the tree. The after counts, the harness shots and the axe count come from the integration step below.

What the pass covers:
- H1, the home with nothing to fix and items set aside: `checkup/derive.ts`, `checkup/rows.ts`, `checkup/aside.ts`, `checkup/AsideRows.tsx`, `checkup/tally.ts`, `checkup/PanelBand.tsx`, `checkup/CheckUpPanel.tsx`, `guided/screens/HomeBar.tsx`, `chat/reduce.ts`, `chat/controller.ts` (`doNow`, `show_list`), `guided/chat-bridge.ts` and `guided/state.ts` (`bringBack`), and the RESULT, CHAT and CHECKUP blocks of `guided/copy.ts`.
- H2, "What did you check?": `chat/scope-lines.ts` and the controller case, with the JOURNAL block of `guided/copy.ts`.
- H3, the recipe JSON block: off `checkup/CheckUpPanel.tsx`, drawn in `chat/ChatCard.tsx` in Developer mode with a non-empty run list, closed by default.
- H4, the diagnosing turn: `chat/reduce.ts`.
- H5, the hidden-for-your-level line with its Settings link, and H6, the couldn't-check line with "See which": `checkup/CheckUpPanel.tsx`; `fixture=unsigned-build` in `adapters/demo.ts` `DEMO_FIXTURES`.
- H7, docs: docs/DEVELOPMENT.md "What looks different under pnpm desktop", docs/TASKS.md rows 34 and 48, docs/archive/DESIGN-HOME-V2.md "As built (2026-10-20, the honest home)", this section.

Checks before the pass, on 630ad25 with only the docs changed:

| check | before | after |
|---|---|---|
| `pnpm --filter @talos/core test` | 94 files, 1115 passed | 94 files, 1115 passed |
| `pnpm exec vitest run` in apps/desktop | 139 files, 1757 passed | 140 files, 1782 passed |
| typecheck and lint | not run by the docs part | `pnpm -r typecheck` clean; no package has a lint script |

Harness, on the static demo build (`VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-honest`, preview on a free port): `home-set-aside`, `home-set-aside-do-now`, `home-hidden-level`, `home-unread`, `home-unread-see-which`, and the re-pinned `chat-scope` and `chat-scope-watch-off`, each read at 900, 1100 and 1512 in light and dark. Results and the axe count are in "The home tells the truth: integration" below.

Not done:
- apps/desktop/qa/README.md line 25 listed five fixture values and did not name `unsigned-build`. The integration step added it.
- The admin root path of f87ba79 (`AS_ROOT` in `src-tauri/src/fix/admin_authorization.rs`) has no unit tests and has not run on a real Mac. It is the maintainer's decision (row 47).

## The home tells the truth: integration (2026-10-20)

Run on HEAD 0ccaf06. The code parts landed as 1a0f15e, 5b80189 and 0ccaf06; the edits below are uncommitted. Static demo build at /tmp/talos-honest, served on port 1651; the preview was stopped afterwards and the port is free.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean, core and desktop (the qa tsconfig included) |
| `pnpm -r test` | core 94 files, 1115 passed; desktop 140 files, 1782 passed |
| lint | no package has a lint script |
| `qa/snap.ts --port 1651 --out qa/screenshots/honest-home`, every walk, on the build before the panel edit | 1022 shots, exit 0, no layout warning |
| `qa/snap.ts --port 1651 --only chat --out qa/screenshots/honest-home-chat`, on the rebuilt bundle after the panel edit | 382 shots, exit 0, no layout warning |
| `qa/axe.ts --port 1651` | 0 violations, 0 serious or critical |
| `qa/motion.ts --port 1651` | every moment measured in both modes; `motion-done-disc`, `motion-cue-bar`, `motion-cue-bar-act` and `motion-fixed-count` skipped with their logged reasons |
| `qa/webkit.ts --port 1651 --out qa/screenshots/honest-home-webkit` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |

Shots read (light and dark, 1100 and 900, 1512 where taken):
- `home-set-aside`: "Nothing for me to fix. 10 wait on you. Your Mac: At risk.", "10 set aside still count in the grade.", "Still urgent: your disk is not locked.", nine rows with "Put off until 23 October" and "Do it now", the octagon on the disk, the triangles on the three high rows, "I leave this one to you" on the admin account, the hidden line, no primary. The chat reads "I've checked your Mac." then "Nothing for me to fix now. 10 wait on you.".
- The folded bar at 900x600 with the same memory (scratch script, not a harness shot): "10 wait on you · At risk" with the "1 urgent" badge, no ticked count.
- `home-set-aside-do-now`: "1 thing to fix. Your Mac: At risk.", "9 set aside still count in the grade.", the disk's walk card with "Show me where" as the one primary.
- `home-result` and `home-hidden-level`: "8 things to fix. Your Mac: At risk.", "2 set aside still count in the grade.", "1 more is hidden for your level. Change it in Settings".
- `home-unread` (`fixture=unsigned-build`): "7 things to fix. Your Mac: Poor.", "I couldn't check 3 things. See which", the Full Disk Access line. `home-unread-see-which` lands on the Couldn't check card with "Network checks are unavailable in this build".
- On every result shot the eyebrow reads "Today: Day 30 of nothing changed." with no Calm word and no icon (At risk and Poor). No result shot draws the recipe JSON block, and none has "I'm reading your Mac now" above the result.
- `chat-scope`, read as text from the demo (`journal=week`): the source line first, "I read 15 of 17 areas.", "The menu bar watch ran 168 times in 8 days and saw 0 real changes today."; with `coverage=off` "The menu bar watch is off now. It ran 168 times in 8 days and saw 0 real changes today.". The shots themselves are scrolled to the end of the answer, so the watch line is cut off at the top.

Fixed in this step:
- `checkup/CheckUpPanel.tsx`, `styles/panel.css`: the hidden line and the couldn't-check line sat at the end of the scrolling body. With eight rows at 1100x760 both fell below the fold, so `home-hidden-level` and `home-unread` showed neither. They now sit outside the body, above the Full Disk Access line, and share its padding. The cost is that the licensed result's eighth row now scrolls at 1100x760; at 1512x900 everything fits.
- `checkup/CheckUpPanel.test.tsx`: the permission line test now expects the hidden note between the body and the line, and no note inside the body.
- `checkup/derive.test.ts`: a new case for the calm icon over a Poor or At risk grade with nothing set aside, and kept over a Good grade.
- `qa/README.md`: `unsigned-build` in the `fixture` row, the scope pins re-read (8 days, 0 real changes today, the source line), a row for the five honest-home shots, the WebKit note on the body scrolling.
- docs/archive/DESIGN-HOME-V2.md "As built (2026-10-20, the honest home)": item 4 says the daily clause stays; item 6 says where the two notes sit; item 9 quotes `JOURNAL.source`.

Seen and not fixed:
- After "Do it now" the band reads "1 thing to fix" and "9 set aside", but the chat opening above still reads "Nothing for me to fix now. 10 wait on you.". The opening is the landing's line and nothing rewrites it.
- No demo state shows the maintainer's exact case: Poor, everything set aside, a Calm daily reading. The dev machine scores At risk. `checkup/derive.test.ts` covers the rule.
- The 1512 title wraps inside the grade: "Your Mac: At" / "risk.".
- "Hello. Tap Check my Mac and I'll look at your settings." stays above a landed result. H4 covered only the diagnosing turn.
- The `bringBack` edge case the home part reported: a rule put off from the batch during this check-up, then brought back. I did not check whether `narrowResult` in `chat/reduce.ts` already drops it from the result card's run rows.
- docs/design/DESIGN-JOURNAL.md section 5 still shows the old sample line "ran 168 times in 7 days and saw 2 changes.". The watch side edits that file, so I left it.
- The `chat-scope` pins assume the walk does not run within 12 minutes after local midnight (the demo's `lastCheckAt` is now minus 12 minutes).

## The honest home: review fixes (2026-10-20)

Fixes for the verified review findings on the chat-side pass. No harness run in this step.

- `checkup/rows.ts` `closingTitle` takes the set-aside count. With nothing open and nothing put off but other items set aside, it reads `RESULT.titleAside` or `titleAsideOne`, never `END.nothing` or `closingAll`. `checkup/derive.ts` and `chat/controller.ts` `close()` pass it. The closing without a result card passes it to `titleOf`.
- `checkup/derive.ts`: the closing band carries `asideUrgentOf(tally)`, so a put-off critical item on an uncapped score is named there too.
- `guided/chat-bridge.ts` `bringBack` plans the step before it writes memory. A rule with no step (a manual fix) keeps its dates and the counts do not drop.
- `chat/controller.ts` `doNow` appends one chat line with the new count from the live tally (`openingLines`), so the chat agrees with the band after the opening's wait-on-you line. The wording reuses `CHAT.lines.resultOne` and `resultCalmOne`; the maintainer has not seen it.
- `guided/copy.ts`: `RESULT.titleAside` and `titleAsideOne` gain "now", and `CHAT.lines.resultAside` and `resultAsideOne` point at them, so the band and the chat read one sentence. Pins updated in `copy.test.ts`, `derive.test.ts`, `CheckUpPanel.test.tsx`, `tally.test.ts`, `qa/harness.ts` and `qa/README.md`.
- docs/TASKS.md row 46 points to row 48 for the JSON block's move; row 48 quotes the new title.
- New tests: `tally.test.ts` closingTitle with an aside count; `derive.test.ts` a closing with only accepted or left-alone items, and a closing with a put-off critical on an uncapped and a capped score; `useGuided.chat.test.ts` bringBack on a manual rule keeps memory; `useChat.test.tsx` doNow says the new count.
- Re-pinned in `useChat.test.tsx`: two end-line tests expected "All done. Nothing left to fix." over a fixture with 2 items set aside; they now expect "Nothing for me to fix now. 2 wait on you.". A closing with something fixed and other items set aside no longer says what was fixed in its title; "All done for now." before the count is the maintainer's call.
- Checks: `pnpm -r typecheck` clean; `pnpm -r test` core 94 files, 1115 passed; desktop 140 files, 1786 passed.

## The home tells the truth: final check (2026-10-21)

Run on the honesty pass's uncommitted working tree, before tiers step 3 started. Static demo build at /tmp/talos-honest-final, served on port 1655; a second build with the fade below at /tmp/talos-honest-more on port 1656. Both previews were stopped afterwards and the ports are free.

| check | result |
|---|---|
| `pnpm -r typecheck` | clean |
| `pnpm -r test` | core 94 files, 1115 passed; desktop 140 files, 1786 passed |
| `cargo test` (`CARGO_TARGET_DIR=target-check`) | 712 passed, 0 failed, 15 ignored |
| `cargo clippy`, `cargo fmt --check` | clean |
| `pnpm --filter @talos/desktop build` | ok |
| `qa/snap.ts --port 1655 --out qa/screenshots/honest-final`, every walk | 1022 shots, exit 0 |
| `qa/axe.ts --port 1655` | 0 violations, 0 serious or critical |
| `qa/motion.ts --port 1655` | every moment measured; `motion-cue-bar-act` and `motion-fixed-count` skipped with their logged reasons |
| `qa/webkit.ts --port 1655` | `home-result-webkit` and `chat-model-waiting-webkit` written, exit 0 |
| `scripts/contrast.ts` | all pairs pass |
| `qa/snap.ts --port 1656 --only chat --out qa/screenshots/honest-more`, after the fade | 382 shots, exit 0 |

Shots read:
- `home-set-aside` (1512, light): "Nothing for me to fix now. 10 wait on you. Your Mac: At risk.", "10 set aside still count in the grade.", "Still urgent: your disk is not locked.", nine rows plus "1 more is hidden for your level". 9 + 1 = 10.
- `home-set-aside-do-now` (1512, dark): "1 thing to fix. Your Mac: At risk.", "9 set aside still count in the grade.", the disk's card with "Show me where". 1 + 9 = 10. The chat adds "I found 1 thing. It is urgent: your disk is not locked." under the opening.
- `home-unread` (1512, light): "7 things to fix. Your Mac: Poor.", "2 set aside", "I couldn't check 3 things. See which". `home-unread-see-which` lists Full Disk Access (1 check) and the unsigned build's network checks (2 checks): 3.
- `home-hidden-level` (1100, light and dark 900): "8 things to fix. Your Mac: At risk.", "2 set aside", the hidden line.

Fixed in this step:
- `home-hidden-level` at 1100x760 drew 7 rows under "8 things to fix". The eighth was below the fold of the scrolling body, and the notes under the body made the list look finished. `checkup/CheckUpPanel.tsx` now measures the body after each render, on scroll and on resize, and sets `more` while rows sit below the fold. `styles/panel.css` fades the body's last 32 px under `.panel-body.more`, and both edges under `.scrolled.more`. Under 1100 the body does not scroll, so the class never sets. Re-shot: the seventh row fades at 1100.
- `checkup/CheckUpPanel.test.tsx`: a case that sets the body's sizes by hand (jsdom lays nothing out) and checks `more` on, then off with `scrolled` on at the end. Panel tests: 72 passed.

Seen and not fixed:
- `home-unread` shows both "I couldn't check 3 things. See which" and the Full Disk Access line, which is one of the 3. Both are true.

## The tiers of 2026-10-20, final check (DESIGN-TIERS steps 1 to 10, 2026-10-21)

Run by the watch side on HEAD 818f533 plus the chat side's uncommitted step 10 (walkChat and walkAi shots, its docs, the `aiUsableFrom` fix in `chat/useChat.ts`). A static demo build served on port 1441; cargo ran under target-check.

| check | result |
|---|---|
| `pnpm -r typecheck`, qa included | clean |
| core vitest | 96 files, 1143 passed |
| desktop vitest | 141 files, 1851 passed |
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test --no-fail-fast` | 713 passed, 15 ignored |
| `qa/snap.ts`, walk by walk | expert 249, ai 132, watch 173, accept 24, chat 424, daily 65, guided 94: 1161 shots, every walk exit 0, no layout warning |
| `qa/axe.ts` | 0 violations at any level |
| `qa/motion.ts` | every moment measured |
| `qa/webkit.ts` | 2 shots, exit 0 |

The first pass stopped three walks and axe on three stale harness lines, now fixed:
- `openOverview` clicked only the foot's "Full check-up" link. On a free home with nothing urgent drawn it is the primary (818f533).
- walkGuided pinned the old `FIRST_RUN.body` (818f533) and the old stopped button, now "Start again" (the chat side).

What the free version looks like in these shots:
- Dev machine: one row (001), "7 more things to fix in the full version. Unlock", primary "Show me where".
- `filevault-on`: "All 7 are in the full version.", primary "Full check-up".
- A hidden finding's page: the lock card only.
- Settings: the free and paid lines and "ChatGPT stays set up. I use it again once you have a licence."

Not verified here, for the maintainer on a real Mac:
- The licence read before mount on a signed build, and the watch's `judge_held` on a `--watch` launch.
- A pasted key relabelling the chat to ChatGPT with "What you ask leaves this Mac."

Open, outside the tiers: the admin fixes that need a real uid of 0 (TL-MAC-002 firewall, 003 stealth, and likely 022 sharing and the `launchctl` rows) still fail on the maintainer's Mac. The AS_ROOT wrapper is killed with signal 9 (journal, 2026-10-21 11:51Z). the maintainer decides between routing them to System Settings for V1, removing the wrapper, or a privileged helper after V1.

Release gate (TASKS row 49): no build with these tiers to users until the aboxho site and the Creem product read EUR 39.

## V1 runs no administrator command, final check (DESIGN-V1-NO-ADMIN steps 1 to 4, 2026-10-21)

The watch side ran this on HEAD bb1393c plus the working tree, which holds:
- the rest of step 2 and the chat side's leftover cleanup;
- all of step 3 and the step 4 docs;
- one harness fix.

The walks ran against a static demo build served on port 1441. cargo ran under target-check.

| check | result |
|---|---|
| `pnpm -r typecheck`, qa included | clean |
| core vitest | 96 files, 1146 passed |
| desktop vitest | 141 files, 1843 passed (one test failed once while cargo ran alongside and passed on the rerun; I did not capture which) |
| `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` | clean |
| `cargo test --no-fail-fast` | 634 passed, 0 failed, 12 ignored |
| `qa/snap.ts`, walk by walk | expert 241, ai 132, watch 173, accept 24, chat 424, daily 65, guided 94: 1153 shots, every walk exit 0, no layout warning |
| `qa/axe.ts` | 0 violations at any level |
| `qa/motion.ts` | every moment measured |
| `qa/webkit.ts` | 2 shots, exit 0 |

The first pass stopped the watch walk and axe on one assertion from step 1. `guided-fishy-disconnect-wired` checked that no `watch_action_apply` was recorded anywhere on the page. The stop screen earlier in the same flow applies `watch.stop_user_agent`, which is correct. The check now covers only the calls after the experts screen, so it tests that the recover route applies nothing. The watch walk and axe were then rerun on a fresh build of the final tree. That build also includes the removal of seven `FISHY` strings that nothing renders, which still said "I'll turn Wi-Fi off".

What the shots show:
- The firewall's page has one action, "Open System Settings". It records `openSettingsPane` with `firewall` and no `fixPreview`.
- No fix sheet mentions a password. There is no `fix-confirm-admin`, `fix-waiting-password` or `fix-wrong-password` shot.
- The batch on `fail=TL-MAC-013` is 013 and 032. Then come the pane steps, then 011 by hand.
- The fishy disconnect and recover screens say "Show me where" and open the Network pane, or the Firewall pane on a wired Mac. Recover sets the closer watch for 1440 minutes.

Not verified here, for the maintainer on a real Mac:
- Each pane route lands on its pane on macOS 27.
- The Network pane URL `x-apple.systempreferences:com.apple.Network-Settings.extension` opens.
- The pane watcher rechecks after the person changes the setting.
- The five in-app fixes have not been run on this Mac in this pass.

## ChatGPT diagnostics and login-item planning (2026-10-21)

Checked on the working tree above e42307a.

- ChatGPT failures now write `[talos:chatgpt]` lines to the development Web Inspector console. They identify the failing phase, task, model, HTTP status, error code, parameter, request ID and response shape when available. Error messages, response text, request bodies and credentials are excluded. Token failures have no HTTP status and use fixed local codes. The logger is removed from the production build.
- A model-access error fetches the current account's model catalog with the same token. The request tries up to three distinct models in catalog order. Hidden models and duplicate ids are skipped. A model-specific unsupported-capability error changes models without dropping the output schema. General permission, quota and stream failures do not switch models. Recovery follows [OpenAI's error guide](https://developers.openai.com/siwc/token-sharing-open-source/errors-and-recovery); model choices come from the [account catalog](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference).
- Cancellation and the 90-second deadline cover model discovery, retries and streaming. The old request returned the stream promise without awaiting it, which cleared the timer before streaming finished. It now awaits the stream before clearing the timer.
- A failing TL-MAC-025 gets one `login_item` step per usable `loginItemName`, with duplicate names removed. If no name can be bound, it opens Login Items and watches the recheck. Any eligible rule without a planned step is listed as by hand. The tests also cover licence gating and unrelated evidence.
- DESIGN-TIERS and TASKS row 49 mark step 10 complete in 7fcc925. DESIGN-V1-NO-ADMIN and TASKS row 50 identify 8f535e7 as the completed cleanup. The removed Wi-Fi strings are no longer an open item. Row 50 remains unverified on a real Mac.

| Check | Result |
|---|---|
| `pnpm -r typecheck` | clean, including QA types |
| `pnpm -r test`, core | 96 files, 1154 passed |
| `pnpm -r test`, desktop | 141 files, 1860 passed |
| `pnpm --filter @talos/desktop build` | passes; the existing chunk-size advisory remains |
| Production JavaScript | `[talos:chatgpt]` absent from all 8 assets |

The live ChatGPT failure has not been reproduced in this pass. Its cause remains unknown. Capture the next development console line or the Network-tab status code. TL-MAC-025 still evaluates to pass or review today; its failure branch was tested with synthetic reports. The real-Mac checks in TASKS remain open.

## Release readiness and native Settings routes (2026-10-21)

Checked on macOS 27.0.1, build 26A434, arm64, above a826410. This pass opened the native System Settings URLs and read pane identifiers and window titles through AppleScript. A window capture confirmed the Firewall result. No preference, firewall state, login item, SSH key or AI sign-in was changed.

| Route | Native window reached |
|---|---|
| FileVault | FileVault |
| Firewall | Network. The old `?Firewall` anchor did not open the Firewall controls. |
| Security | Privacy & Security |
| Software Update | Software Update |
| Lock Screen | Lock Screen |
| Users & Groups | Users & Groups |
| Sharing | Sharing |
| Login Items | Login Items |
| Time Machine | Time Machine |
| Full Disk Access | Full Disk Access |
| Automation | Automation |
| Apple Intelligence | Siri. Apple Intelligence model controls were not verified. |
| AirDrop | AirDrop & Continuity |
| Network | Network |

The Firewall route now opens Network without the ignored anchor. The guided firewall, network-probe and wired containment instructions name Network > Firewall before the switch or Options. This matches [Apple's Firewall guide](https://support.apple.com/en-euro/guide/mac-help/mh34041/mac), which opens Network and asks the person to select Firewall. The existing UI copy limits remain enforced. The snapshot and generated watch fixture were refreshed; the fixture diff changes only 24 copies of the two guided `where` strings.

The aboxho working tree now has the EUR 39 price and the current free and paid features on the seven shop pages. The static app preview and privacy copy no longer promise an administrator-password dialog. The venture README, licence plan, deployment notes and go-live lists agree. The admin list has a separate manual Creem-price gate, since the API's product-id check cannot verify a price. Expiry and VAT were still open in this pass; the maintainer's later answers are recorded below. Other legal placeholders remain unresolved.

| Check | Result |
|---|---|
| Talos typechecks, including QA | clean |
| Core tests | 96 files, 1154 passed |
| Desktop tests | 141 files, 1860 passed |
| Rust pane contract | 1 passed |
| Rust no-shell/no-root contract | 4 passed |
| Rust watch fixture contract | 11 passed |
| `cargo fmt -- --check`, clippy with warnings denied | clean |
| aboxho shop production build | passes, including the static-output and link checks |
| aboxho admin typecheck | passes |
| Built shop copy | old EUR 24, three-free-fix and free-remote-AI claims absent |

The aboxho commands used Node 24.6.0 and emitted its existing Node 22 engine warning. A Node 22 build was not verified in this pass.

Release blockers observed:

- `security find-identity -v -p codesigning` found zero valid local identities, including outside the sandbox. A Developer ID Application identity and notarisation credentials are still needed.
- `gh secret list --repo C00kieMonsta/talos-labs --json name` returned an empty list. CI has none of the release secrets yet.
- The live Creem price, product ids and webhook setup have not been verified. No site or release was deployed.
- Licence expiry and VAT were awaiting the maintainer's answers in this pass; see the follow-up below. Seller details, legal text, the CIS decision and the licence-key backup destination remain open. The signing-key file exists with mode 0600; it was not copied without a destination.
- These native URL probes do not verify navigation from the app, the pane watcher after a change, the five in-app fixes, Keychain prompts, live AI calls, signed notifications or the signed DMG. TASKS row 50 remains not yet verified.

## Licence decisions and shop copy (2026-10-22)

the maintainer chose continued paid features in builds released within the licence year and EUR 39 including VAT. The existing validator already accepts eligible builds indefinitely. No licence validation code changed.

The app's licensing, task and release docs now record these decisions. The aboxho home, buy, FAQ and draft terms pages state VAT and continued access. Its venture README, licence plan, deployment notes and both go-live lists agree. The Creem gate remains manual and requires tax-inclusive pricing with a verified EUR 39 checkout total. The live product has not been configured or verified in this pass.

| Check | Result |
|---|---|
| Existing licence parse and entitlement tests | 2 files, 17 passed |
| Shop production build from the reviewed source copy | passes, including static-output, CSP and link checks |
| Built home, buy, FAQ and terms pages | VAT and continued access present; resolved decision placeholders absent |
| Applied aboxho files | all nine match the reviewed source copy |
| aboxho admin typecheck | passes; existing Node 22 engine warning under Node 24.6.0 |
| Both repositories' diff whitespace checks | clean |

The pending AWS SSO authorization expired. AWS setup remains unverified. The recommended signing-key backup is an encrypted password-manager copy plus an encrypted offline copy stored elsewhere, with a restore check against the app's public key. Storage locations have not been chosen, and the key has not been copied. The other signing, legal, shop and real-Mac release gates remain open.

## V1 design regression and local universal packaging (2026-10-22)

Checked above 63e1137 with the uncommitted changes in both repositories. The per-design map and remaining release gates are in [V1-VERIFICATION.md](V1-VERIFICATION.md). It covers all 28 DESIGN files and distinguishes current V1 requirements from superseded designs and post-V1 work.

### Corrections

The watch walk failed on three old Firewall sentences left after the native route correction. Its literal checks now name Network > Firewall. The watch walk and accessibility pass were rerun without weakening their assertions.

The provider audit found three request-contract mismatches. ChatGPT inference now omits max_output_tokens and uses stream=true in both transports. Rust buffers the bounded watch stream and accepts a verdict only from response.completed. Partial output, incomplete streams and errors produce no verdict; a streamed usage-limit error maps to limit_reached. OAuth refresh includes resource=https://api.openai.com/v1. The shared request fixture was regenerated. Sources re-read: [OpenAI preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

In aboxho, four new regressions first reproduced refunded keys becoming active or being issued after a retry. Payment retries now stop on a refunded order. A consistent order read after signing catches a refund that arrived during issuance. Email completion uses an UpdateCommand for email fields only, so it cannot overwrite revocation. An unknown refund asks for a retry instead of being discarded. Signed events that cannot be parsed return 400 instead of being acknowledged. Additional tests cover out-of-order delivery, failed sends, consistent reads and signature/dispatch failures. Unit tests mock the SSM reader and make no AWS requests. Creem's [webhook contract](https://docs.creem.io/code/webhooks) documents retries and duplicate delivery; a live Creem purchase remains a separate gate.

The draft licence and changelog now describe the current free tier, five user-level fixes, EUR 39 including VAT and continued paid features in eligible builds. Other legal placeholders remain for the maintainer. The provider-policy decision to ship ChatGPT and Claude without waiting for approval remains unchanged.

### Final automated checks

The final JavaScript checks use the existing Node 22.18.0 installation. No global Node configuration was changed.

| Check | Result |
|---|---|
| Core tests | 96 files, 1,154 passed |
| Desktop tests | 141 files, 1,860 passed |
| Rust default tests | 636 passed, 12 opt-in tests excluded |
| Native opt-in Rust tests | 11 passed; signed netstat test excluded |
| Typechecks | core, desktop, QA, shop backend and shop admin pass |
| Clippy, rustfmt | clean, including the native QA examples |
| Chrome walks | expert 241, guided 94, AI 132, watch 173, accept 24, chat 424, daily 65 screenshots; every walk exits 0 |
| axe | 0 violations |
| Motion, WebKit, contrast | pass |
| Production web builds | desktop and shop pass; desktop retains its existing chunk-size advisory |
| Shop backend/repository/controller tests | 6 files, 35 passed |
| Shop admin tests | 2 files, 9 passed |
| Changed shop backend files | ESLint clean |
| Version and notices | version fields agree at 0.1.0; notices regenerate without a diff |
| Whitespace | both repositories clean |

The browser walks use a static demo build. The later ChatGPT changes affect transport contracts, which are covered by the final core, adapter, Rust and shared-fixture tests. No UI implementation changed after the walks.

### Native evidence

The host is macOS 27.0.1, build 26A434, arm64. A real collection completed all 17 sections: 16 were readable and listeners returned permission_denied. The core accepted and evaluated that state. The native probe sweep, Automation status, Full Disk Access probe, Remote Login check, real helper, Claude binary verification/download and synthetic Claude recorder tests passed. The signed netstat test remains excluded until a Developer ID build exists.

TL-MAC-025 passed through the production PlanStore, preview, apply and collector recheck using a throwaway app and login item. The original login-item list was preserved. A second run held the QA item for app inspection and then removed it. The app's saved report showed 025 as review while the item existed; a subsequent report from the optimized QA app shows pass after removal. No QA login item or bundle remains.

The native welcome, home, full check-up and persisted report were inspected. GUI control returned “osascript is not allowed assistive access” (-25211). Automated typed-rescan, pane navigation and watcher flows are therefore not counted as verified. TASKS row 50 remains unverified by the maintainer.

A live ChatGPT probe stopped at the credential read before any HTTP request. It did not capture an HTTP status or establish the cause of the earlier failures. A Claude probe reports NotConnected under Talos's existing configuration. Both the build-output helper and the helper inside the optimized app start and report model_not_ready. No live model answer, watch verdict or reading is claimed.

### Local app and DMG

An optimized universal 0.1.0 app and DMG were built from the current tree with ad hoc signing. No version was bumped, no tag or GitHub release was created, and nothing was published. The first GitHub release workflow run remains open.

Artifacts are under `apps/desktop/src-tauri/target-check/universal-apple-darwin/release/bundle/`:

- `macos/Talos Labs.app`, 25.09 MiB.
- `dmg/Talos Labs_0.1.0_universal.dmg`, 11.76 MiB.
- DMG SHA-256: `5a94276a38078a2ea5a90915561b329177425729690505d5e00562f782de4111`.

Both bundled executables contain x86_64 and arm64. The MacOS folder contains only talos-desktop and talos-ai. codesign deep/strict verification and the DMG checksum pass. The app carries hardened runtime and only the Apple-events entitlement. Its signature is ad hoc with no Team ID. Notarisation was skipped because no credentials exist, and Gatekeeper rejects the QA app.

The DMG was mounted read-only. Finder reports icon view, bounds 10,60,670,460, size 660 x 400, app position 180,236 and Applications position 480,236. The Applications symlink, background, volume icon and .DS_Store are present. The QA volume was ejected after inspection. Developer ID signing, notarisation and a signed download on a second Mac remain open.

### Shop, backup and owner gates

Read-only HTTP checks returned 200 for buy, download, privacy, terms, refund and FAQ. EUR 39 is already live. The checkout and download still contain REPLACE_ME links, and legal pages still contain draft owner decisions. This pass made no live shop changes. Production AWS SSO authorization expired before completion. SSM, SES, DKIM, mailbox, Creem product/tax settings and a live test purchase/replay/refund remain unverified.

[KEY-BACKUP.md](../KEY-BACKUP.md) prepares encrypted storage and a restore check that validates GnuPG's exit status before comparing public keys. The documented verifier passed with a generated throwaway key and rejected a wrong public key and corrupt ciphertext. The real signing key was not read or copied. Its vault and offline backup destinations remain undecided.

No commits or pushes were made. Remaining work needs the maintainer's certificate and notarisation credentials, AWS/Creem sign-ins, seller/legal choices, backup destinations, Accessibility access and live AI setup. The admin helper, Windows and malware research remain outside V1 as recorded in the design map.

## UI alignment with the latest plans (2026-10-22)

The later DESIGN-MOVE-ASIDE plan adds user-level move and restore screens. Its UI review is recorded in [UI-DESIGN-REVIEW](UI-REVIEW-HISTORY.md). the maintainer asked to keep this work separate from the active engine session.

The current check passes 1,155 core tests, 1,879 desktop tests, both typechecks, production and demo web builds, the full axe walk with zero violations, motion and reduced motion, WebKit and the targeted look-card and undo flows. The full screenshot walk produced 1,100 images. The final watch walk produced 189. Both ended with no layout warnings. Native limits are in that review. Evidence is under `/tmp/talos-ui-design-20261022`.

## Full Disk Access and app identity (2026-10-22)

The running app was `/Applications/Talos Labs.app`. Its metadata named `Talos Labs`, bundle id `si.taloslabs.desktop`, executable `talos-desktop` and icon `icon.icns`. The icon existed, but the bundle had no `Contents/_CodeSignature/CodeResources`. Strict signature verification failed with "code has no resources but signature indicates they must be present". The default build command had bypassed bundle signing. The System Settings screenshot showed an executable row with a generic icon. That row's target path was not verified.

The build scripts now use ad-hoc bundle signing on macOS when no signing identity or imported certificate is set. A stubbed build command verified the fallback, explicit identity, certificate-only path, explicit empty override and argument forwarding. Release identities are preserved. Full Disk Access help selects the complete app from Applications. The shared permission flow offers a conditional restart after ten seconds even without a focus event, continues checking for a real grant, returns to Open after a failed Settings launch and ignores pending results after unmount. Settings uses that flow and refreshes the permission status. About includes the existing Talos mark and name.

Validation: all 1,888 desktop tests pass, including the Settings route, missing focus events, a later grant, failed pane opening, continuation storage and cleanup. Desktop and QA typechecks pass. Light and dark screenshots at 900 and 1100 px show the permission row and About mark, with no horizontal overflow and zero axe violations. Evidence: `/tmp/talos-fda-all-tests.log`, `/tmp/talos-fda-typecheck.log` and `/tmp/talos-fda-qa/`.

`pnpm desktop:build --bundles app` produced the host release app at `apps/desktop/src-tauri/target/release/bundle/macos/Talos Labs.app`. The app and `talos-ai` helper pass `codesign --verify --deep --strict`. The app signature now names `si.taloslabs.desktop`, carries hardened runtime and only the Apple-events entitlement, and seals its resources. Its icon matches the committed `icon.icns` byte for byte. The signature is ad-hoc and notarisation was skipped. Evidence: `/tmp/talos-fda-qa/native-bundle.json`. The build was revealed in Finder. The running copy in Applications was left for the maintainer to replace after quitting it.

The macOS Full Disk Access grant and its row name/icon after adding the replacement remain manual checks. Local ad-hoc rebuilds may invalidate an old grant. Developer ID signing and notarisation remain open. Full Disk Access does not fix the local-build socket table limit.

## Cancel a manual setting watcher (2026-10-22)

the maintainer could open a setting and become stuck on "Watching for the change" after deciding to leave it alone. The panel and chat log now offer Cancel beside See if it worked. Cancel stops the watcher and restores the same step's Show me where and Do this later controls. It leaves the finding open, keeps the walk in place and writes no fixed, accepted or snoozed outcome. The heading keeps keyboard focus and the status says "Stopped watching." An already confirmed pass settles normally. Late polling results are discarded. Cancelling during a manual recheck clears its watcher too. Retry waits for that read to finish.

Validation: all 1,896 desktop tests pass, with desktop and QA typechecks. The regressions cover cancellation through the guided bridge and chat controller, retry, activity cleanup, a late poll, a manual recheck, the panel controls and keyboard focus. Browser checks passed in light and dark at 900 x 600 and 1100 x 760, with zero axe violations, no horizontal overflow and a visible focused heading. The step remained idle after twelve seconds and Do this later still reached the closing view. Evidence: `/tmp/talos-cancel-all-tests.log`, `/tmp/talos-cancel-typecheck.log` and `/tmp/talos-cancel-qa-final/`. The screenshot harness also includes `home-walk-cancelled`.

The host release build passed. The app and helper pass deep, strict signature verification, with the correct bundle identifier and the existing app icon. The signature remains ad-hoc. Native evidence is `/tmp/talos-cancel-qa-final/native-bundle.json`. The replacement app was revealed in Finder at `apps/desktop/src-tauri/target/release/bundle/macos/Talos Labs.app`. The installed app was left for the maintainer to replace after quitting it.


## Threat response and local model review on 2026-10-23

The installed app at `/Applications/Talos Labs.app` is running. Its executable differs from the existing release bundle, and `codesign --verify --deep --strict` fails because the installed bundle has no resource seal. Earlier source fixes cannot be treated as verified in that installed copy.

The disconnect guide now opens Network for wired and Wi-Fi Macs and covers all active network links. Incoming filtering has a separate action and an Apple source. Declining that action no longer hides the disconnect guide on a wired Mac. Recovery leaves firewall settings intact and explains that completing the steps does not prove the cause is gone. The keep-running advice includes the shutdown exception for an active attack that cannot be disconnected.

The Ollama adapter checks the selected model in the local server's model list with a three-second deadline. Missing models, server errors and malformed responses report unavailable. Developer mode no longer bypasses the availability result. Probe and inference requests refuse redirects. This establishes server and model-list availability, not successful inference or a locally stored cloud-model proxy.

Validation: 1,155 core tests and 1,907 desktop tests pass. The new readiness and containment regressions failed against the old implementation. Typechecks, production and isolated demo web builds, rustfmt and clippy pass. Three Rust playbook tests and three Rust contract tests pass. The watch walk produced 189 screenshots with no layout warnings. Its axe walk reports zero violations. Wired disconnection and recovery screenshots were inspected.

Evidence: `/tmp/talos-protection-tests-20261023.log`, `/tmp/talos-protection-qa-20261023/` and `/tmp/talos-protection-axe-20261023.log`. Browser checks use demo adapters. No real network connection was disabled, no file was quarantined and no local-model inference was benchmarked. The file scanner, embedded runtime and verified isolation architecture remains proposed in [DESIGN-LOCAL-PROTECTION](../design/DESIGN-LOCAL-PROTECTION.md). Changes remain uncommitted.

The fresh host arm64 bundle built successfully with `CARGO_TARGET_DIR=target-check pnpm desktop:build --bundles app`. It is at `apps/desktop/src-tauri/target-check/release/bundle/macos/Talos Labs.app`. Both the app and helper pass strict signature verification. The app has its resource seal, the correct bundle identifier and an icon identical to the source. Signing is ad hoc. Evidence is `/tmp/talos-protection-qa-20261023/native-bundle.json`; the build log is `/tmp/talos-protection-native-build-20261023.log`. The running Applications copy was not replaced or quit. Native UI checks must use the new bundle after replacement.


## Home V2 and Mineral audit on 2026-10-23

the maintainer selected Home V2 and Mineral for the design audit. [UI-DESIGN-REVIEW](UI-REVIEW-HISTORY.md) records its contract map, measured defects and fixes. Wrapped drafts now resize up to 140 px and shrink after deletion or a width change. Watch alerts and promoted cards reveal themselves in a stacked window. A fresh panel's fade follows its own scroll position. Mineral's stale sidebar, kit-path and AI-badge rules now identify the current design decisions.

Core 1,155 and desktop 1,908 tests pass. Typechecks, production and static demo builds, contrast and motion checks pass. The guided walk produced 94 screenshots and the chat walk 428, without layout warnings. Guided and chat axe walks report zero violations. The new `qa/home-design.ts` passes in Chrome and WebKit at the design widths and in both colour schemes. Its alert checks cover normal and reduced motion without a screenshot helper scrolling the page. The existing WebKit result and waiting-turn checks pass.

The fresh arm64 local bundle is at `apps/desktop/src-tauri/target-check/release/bundle/macos/Talos Labs.app`. App and helper pass strict signature verification. It has a valid resource seal, the correct identifier and the source icon. Signing is ad hoc. Evidence is `/tmp/talos-home-audit-qa-20261023/native-bundle.json`. The installed copy still fails resource verification and was not replaced or quit. Native VoiceOver, live AI and actual settings changes remain separate gates.

## Second Home V2 verification pass (2026-10-23)

Fixed three reproduced AI readiness races. Old provider results no longer populate or block the selected provider's readiness. A retired polling interval cannot stop its replacement. All three new regressions failed before the fix and pass after it.

Core 1,155 and desktop 1,911 tests pass. The default Rust suite passes 653 tests with 12 opt-in tests excluded. Core, desktop and QA typechecks pass. Clippy, rustfmt and the host native build pass. The focused Home V2 layout checks pass again in Chrome and WebKit. The new recovery walk passes 28 cases in each browser, with no runtime errors. The AI axe walk reports zero violations.

Backed up the old installed app to `/tmp/talos-second-native/previous/Talos Labs.app`, then replaced it with the fresh bundle after a graceful quit with an empty composer. The installed app and helper pass strict signature checks. The installed executable matches the build's SHA-256. Signing is ad hoc.

Native AX interaction verifies typed “Check again”, completed collection, Full check-up, Back, and cancellation of the manual disk step's watcher. The report contains all 17 sections, with listeners permission_denied and the other 16 readable. No security setting was changed. The first background capture was blank; the foreground home rendered. the maintainer confirmed that the closes during inspection were manual. They are not counted as app failures. A stable native 900 px capture and the actual System Settings destination remain unverified.

Evidence is under `/tmp/talos-second-native/` and `/tmp/talos-second-{design,recovery}-{chrome,webkit}/`. Logs use `/tmp/talos-second-*.log`. See UI-DESIGN-REVIEW for the scope and remaining native gates. Source changes remain uncommitted.


## File protection and embedded local AI, 2026-10-23

This is a first native integration. It does not establish endpoint protection, malware efficacy or verified host isolation. The local Qwen provider remains experimental and is not selected automatically.

| Check | Result |
|---|---|
| Core and desktop typechecks, including QA scripts | Pass |
| Full JavaScript suites | 1,155 core and 1,926 desktop tests pass |
| Default Rust suites | 681 pass, 12 existing native/integration cases ignored |
| `cargo clippy --all-targets -- -D warnings`, formatting and diff whitespace | Pass |
| Production web build and separate static demo build | Pass |
| File review, move, restore, monitoring and model setup browser flows | Chrome and WebKit pass at 900, 1100 and 1512 px, light and dark. Six Settings sections, no horizontal overflow, no serious/critical axe violations and no browser runtime errors. |
| Home V2 regression checks | Chrome and WebKit draft sizing and alert visibility pass. Chrome passes 28 scan/chat recovery cases at 900 and 1100 px in both schemes. |
| Native scanner plumbing | Official ClamAV 1.5.4 databases, inert EICAR fixture, ordinary file, oversized file and symlink. Partial coverage, durable incident, verified move and restore pass in a scratch home. |
| Native file safety and recovery | Links, hardlinks, replacements, corrupt state, cancellation, exclusive destinations, timestamp rollback, startup scratch cleanup, interrupted actions, preservation/recovery after removal and late-worker admission tests pass. A fresh copy of a held file is a separate incident. Rescans refresh the identity of an existing detection. |
| Local runtime build | Pinned static completion runner builds for arm64 and x86_64. Universal file contains both architectures. CPU flags are portable. Metal is embedded. Network transports are disabled. |
| Native model inference | Six synthetic requests pass through the pinned GGUF, fixed Qwen template, JSON grammar and production Rust child runner. All return parseable objects. Core plus local output checks accept three and reject three. |

Native measurements used this Mac, macOS 27.0.1, Apple Silicon and 48 GiB RAM. They are not cross-hardware benchmarks. The scratch FSEvents notification arrived in 12 ms. The final scratch run took 6,308 ms from event to persisted verdict. A requested move took 20 ms and restore passed. The previous run took 8,758 ms and 21 ms respectively. An earlier scan during concurrent builds took 21.6 seconds. Cold database loading remains a response-latency limit. No automatic isolation deadline has been established.

The final portable model runner returned six samples in 3.1 to 5.8 seconds. Repeated summaries, leaked response field names and a blanket safety claim were rejected by core or the new local checks. Two accepted explanation samples were useful. One accepted firewall answer still had the wrong scope flag. Format validation does not establish factual accuracy. An earlier narrow runtime sample used about 1.53 GB peak resident memory. Total app-plus-scanner memory, low-memory behaviour and battery use remain unmeasured.

Browser evidence is under `/tmp/talos-protection-browser-chrome`, `/tmp/talos-protection-browser-webkit`, `/tmp/talos-protection-home-design`, `/tmp/talos-protection-home-webkit` and `/tmp/talos-protection-home-recovery`. Native logs are `/tmp/talos-protection-native-smoke-final.log` and `/tmp/talos-local-native-output.json`. Local model validation detail is `/tmp/talos-local-model-qa/validated.json`. The tracked QA script and Rust examples make the checks repeatable.

Remaining native acceptance: a full fresh model download through Settings, background file detection with the main window closed, a file-notification tap, Intel execution, 8/16 GB hardware and battery measurements. ClamAV is a separately installed dependency. Rules currently update through the explicit Settings action. Supported execution blocking, verified process containment, two-way network isolation and root-owned quarantine require the signed helper/system-extension work in DESIGN-LOCAL-PROTECTION.


The final universal bundle is installed at `/Applications/Talos Labs.app`. It is 43.15 MiB. The app, `talos-ai` and `talos-local` pass deep/strict signature checks. This is ad-hoc local signing, without notarisation. The installed executable SHA-256 is `ec735e2504d2e9596032fd42f25595288a453212a52d01c0ee798ea94ac7d8bf`. Its code comes from repository checkpoint `63c96bd`.

Native Accessibility checks opened Settings, resized to 900 x 600 and read ClamAV 1.5.4, current rule dates and an enabled Check files button. The local model disclosure showed Qwen3.5 2B, Downloaded and verified, and an enabled Use local model button. The verified QA weights and official databases were prepared in private app data. The current provider was not changed and file monitoring was not enabled. The window was restored to 1100 x 760 and closed. Filtered native evidence is in `/tmp/talos-protection-native/settings-file-status.json` and `settings-model-status.json`. The previous installed app is preserved under `/tmp/talos-protection-native/previous`.


## Software advisory detection, 2026-10-23

The first advisory layer checks PHP and Node.js installation headers and LiteLLM distribution metadata. It matches versions locally, distinguishes a known malicious release from an exact payload hash, and keeps the posture score separate. Project environments are added through a native folder picker. The check-up and opted-in menu bar watch recheck supported metadata offline. Manual updates fetch the same fixed upstream sources on every Mac. Inventory and paths never enter those requests or model payloads.

Final targeted verification:

- Core suite: 1,155 tests pass. The desktop suite passed 1,935 tests before the final two advisory UI cases were added. The final targeted advisory suite passes all nine cases. Type checks and the production frontend build pass. Vite retains its existing large-chunk advisory.
- Native advisory suite: all 17 tests pass. Coverage includes release boundaries, exact npm versions, patched-range exclusions, unsupported syntax, source validation, pagination, platform filtering, safe metadata reads, symlinks, private persistence, cancellation, stale dates, retained evidence, notification deduplication and bounded result allocation.
- Native library and example Clippy checks pass with warnings denied.
- Live production-path update and local inventory pass in a private temporary data folder. It reads ten runtime installations and produces 227 installation/advisory matches, zero collection gaps and zero unevaluated comparisons. These counts include older installed runtimes. They do not establish that a runtime is running, reachable or exploited. The temporary records are removed. The existing app records are unchanged.
- The browser review flow passes in light and dark modes at 900 and 1512 px. Refresh clears the stale-data note. Prior evidence stays visible for incomplete checks. Source actions use IDs. No serious or critical axe findings, horizontal overflow or browser runtime errors were recorded. Evidence is in `/tmp/talos-advisory-browser`.

The broader Rust suite recorded 662 passed, one failed and ten ignored tests. Its failure is `protection::process::tests::a_moved_aside_executable_can_still_be_matched_by_its_vnode` in concurrent file-protection work. A later all-target Clippy run was blocked by `unwrap_used` diagnostics in the concurrently added `tests/protection_process_response.rs`. Advisory tests and library/example Clippy pass independently. These wider checks are not recorded as green.

Repeatable commands are in DEVELOPMENT.md under Software advisory checks. Native logs are `/tmp/talos-advisory-native-tests-final.log`, `/tmp/talos-advisory-native-smoke-final.log` and `/tmp/talos-advisory-clippy-lib-final.log`. The wider failure is in `/tmp/talos-advisory-rust-tests.log`.

Limits: metadata does not verify executable bytes or vendor backports. PHP extension-specific records, other packages, lockfiles, containers, embedded runtimes, certificate stores, cloud incidents and remote servers are outside this version. Upstream sources may lag disclosure. The bundled malicious-release and hash list changes through reviewed Talos releases. Downloads use authenticated HTTPS and schema/source validation, without an independently signed Talos feed. Native folder-picker and notification-tap acceptance remain unverified. No installed application bundle was replaced by this task.


## Native file response and 4B local AI, 2026-10-24

The universal app is installed at `/Applications/Talos Labs.app`. The app and both bundled runtimes pass strict signature checks and contain arm64 and x86_64. The bundle is 44.03 MiB. Its executable SHA-256 is `06e0a1dc7d5f417c9a5ad4b7b891920055faa35b054e329ff3a6685e6f50b9be`. Signing is ad hoc. Later advisory-research edits in the shared working tree are outside this installed-build result.

Native Accessibility checks used the minimum 900 by 600 window. The native picker selected a private QA subfolder inside Downloads. AI was switched off. After the empty-folder reconciliation finished, the main window was closed. A newly written EICAR fixture produced a persisted detection after 6,934 ms. No main-sized window was visible at the write. The incident survived a full app restart and appeared in the Home review alert.

A second test started another background scan. ClamAV was still running when the move was confirmed. The action cancelled only the monitor's scan, moved the fixture and verified its new location in 199 ms, including the confirmation interaction. Restore also passed. The text fixture's native program preview reported zero matches, showed inspection gaps and offered no stop confirmation. This result does not claim that the account had no running malware.

The 4B option showed Downloaded and verified, with Use local model enabled. Both pins have verified weights in private app data. The native Qwen3.5 4B production runner returned six synthetic responses in 4.1 to 6.2 seconds. All six passed core and local output checks. The same 2B comparison accepted three of six. This small sample is not an accuracy score. The 4B greeting still supplied an unsolicited security summary. One direct runtime sample reached 3.26 GB maximum resident memory, excluding Talos and ClamAV.

Browser review, stop confirmation, move, restore, folder selection, monitoring and both model setup flows pass in Chrome and WebKit at 900, 1100 and 1512 px, light and dark. There are six Settings sections, no horizontal overflow, no serious or critical axe findings and no runtime errors. The earlier full desktop suite passed 1,935 tests. The later targeted advisory, model and file suites passed all 21 cases. Type checks passed.

The original Apple AI provider and enabled setting were restored. File monitoring is off with its original all-Downloads scope. Only the restored QA fixture, its incident and its holding metadata were removed. Other incidents and software-advisory records were preserved. The window was restored to 1100 by 760 and closed. The previous bundle is under `/tmp/talos-protection-native/round3/previous`.

Evidence: `/tmp/talos-protection-native/round3/background-result.json`, `priority-result.json`, `restart-alert-ax.json` and `model4b-verified-ax.json`; `/tmp/talos-local-4b-native-output.json`; `/tmp/talos-local-model-qa/4b-native-validated.json`; `/tmp/talos-protection-round3-chrome` and `/tmp/talos-protection-round3-webkit`.

Remaining acceptance includes a complete fresh download through Settings, notification taps, Intel execution, lower-memory Macs and battery measurements. The 4B file was downloaded to QA storage, hash-verified and prepared in app data, then verified by the native status path. This does not test the complete Settings download interaction. Same-account program response is explicit and bounded. Full network isolation, execution blocking, persistence removal and protected root-owned quarantine remain outside this build.

Final verification after the fixture-signing correction: all 32 protection cases and both dedicated force-stop/restart cases pass against checkpoint `6a3ed7e` plus the test-only follow-up. All-target Clippy passes with warnings denied in that isolated checkout. This resolves the copied-executable and missing test-lint allowance failures recorded in the earlier advisory report. The final shared working tree also passes `cargo check --all-targets` and desktop/QA type checks after the concurrent research compile errors were corrected. The new research behaviour itself is outside this pass's native acceptance.


## Internet threat watch, 2026-10-24

The corrected scope is general discovery of critical incident types with LLM internet research. It is not a fixed PHP, Node.js or LiteLLM incident check. The deterministic version and payload layer remains available as supporting evidence.

The default-off native watch researches critical vulnerabilities, active exploitation, malicious packages or images, certificate incidents and vendor or cloud breaches. It uses the selected ChatGPT model with hosted live web search, or the existing verified Claude plan route with WebSearch, WebFetch and StructuredOutput only. Research is built in Rust. A webview cannot submit a research prompt, source URL or arbitrary path. Missing web support produces an error without a memory-only substitute.

Discovery reads arbitrary app, Homebrew, Python and selected npm-lockfile product names without executing package code. Versions, paths and raw metadata stay local. Public product names and followed services are disclosed to the selected provider and its web services after opt-in. The provider is independent of the explanation provider. Background attempts persist before execution and run at most every six hours while Talos remains alive. Inventory names rotate in batches of 60. Followed names are always included.

Results require a successful live search and citations observed in that run's provider tool results. Unobserved source URLs, unknown incident categories, missing citations, old or future source dates, oversized output and command text in recommendations are rejected. The model is instructed to prefer primary sources. Native validation proves citation provenance and structure, not the authority or truth of every claim. Product-name relevance is labelled as requiring version and exposure verification. Cloud use, certificate trust, container contents and remote-host exposure remain outside local validation.

Validation:

- Full native regression suite passes: 682 library tests, with 11 opt-in tests ignored. All integration and contract suites pass.
- Native advisory suite: 36 tests pass. One live-provider test is ignored by default. Cases cover new products, source provenance, fabricated citations, incomplete Responses streams, native-only task access, web-only Claude tools, live search versus fetching a known page, bounded settings and schedules, cancellation, persisted history, visible worker errors and notification deduplication across title and citation changes.
- Full desktop UI suite: 1,946 tests pass. Eight threat-watch UI tests cover default-off behavior, consent, provider and followed-name settings, manual research, kept reports after failure, source indices, cancellation, Home review and general-awareness labels.
- Typecheck, production web build, Rust formatting and Clippy across all targets pass. The production build retains its existing chunk-size warning.
- Chrome preview passes at 900 and 1512 px in light and dark mode. The flow enables research, edits followed services, renders a new supply-chain incident with unverified-exposure wording, opens its stored source action and disables the watch. It also retains the deterministic advisory review and partial-result checks. There is no horizontal overflow, browser runtime error or serious/critical axe violation. Artifacts are under /tmp/talos-research-browser.
- Live Claude research was attempted with public synthetic names only. The existing Talos connection returned NotConnected before generation. No live source-grounded model report was verified. ChatGPT subscription web-search support also remains unverified with a connected account. The UI handles unavailable connections and models explicitly.

Full native regression results are in /tmp/talos-research-native-full-final.log. Targeted results are in /tmp/talos-research-native-targeted-final.log. Other logs are /tmp/talos-research-ui-full.log, /tmp/talos-research-types.log, /tmp/talos-research-build.log and /tmp/talos-research-clippy-final.log. The live check is /tmp/talos-research-live.log.

No installed application bundle was replaced by this work. Research remains off until enabled in the updated build. No commit or push was made.


## Guided workspace and AI recovery, 24 October 2026

Home now leads with guidance and one Guide me action. The checklist is available on request. The header has labelled Guide, Security, Software and Settings destinations. Software advisories group by product and recovery type. Evidence and coverage remain available through disclosures.

The installed Apple helper and the fresh review bundle both returned `model_not_ready` from a read-only availability request. Both exited with code 0. This is a model readiness blocker on this Mac. No live Apple answer was obtained. The UI shows that state, links to Apple settings, offers Change AI for eligible users and rechecks readiness on focus. Guided review needs no generation request and starts with the critical setting. The AI context receives aggregate software counts and coverage. It receives no installation paths or advisory source text.

Verification:

| Check | Result |
|---|---|
| `pnpm -r test` | 1,155 core tests in 96 files and 1,956 desktop tests in 152 files pass. |
| `pnpm -r typecheck` | Core, desktop and QA pass. |
| `qa/guidance.ts` | Eight Chrome and eight WebKit flows pass in light and dark. Sizes: 900 × 600, 900 × 850, 1100 × 760 and 1512 × 900. Model reason, no-model guided review, navigation, draft retention, checklist and grouped advisories pass. No runtime errors, horizontal overflow or serious/critical axe findings. |
| `qa/home-recovery.ts` | 28 Chrome and 28 WebKit cases pass. Three scan failures, Stop/restart and three model failure retries recover through visible controls. A model retry sends the original question once. |
| `qa/advisories.ts` | Four software and threat-watch flows pass. Retained findings remain visible after an incomplete recheck. No browser runtime errors or serious/critical axe findings. |
| Native review bundle | `pnpm --filter @talos/desktop desktop:build --debug --bundles app` passes. The host-architecture debug app is 84.15 MiB. `codesign --verify --deep --strict` passes for the app and both helpers. This is a local ad-hoc signed build. |

Browser evidence is under `/tmp/talos-guidance-browser`, `/tmp/talos-guidance-webkit`, `/tmp/talos-guidance-recovery`, `/tmp/talos-guidance-recovery-webkit` and `/tmp/talos-advisory-browser`. Browser answers and threat reports are fixtures. They do not verify live web research or model quality. The production web build retains its existing chunk-size warning. The current snapshot script is documented in qa/README. Older Home V2 snapshot walks still describe the prior layout.

The review bundle is at `apps/desktop/src-tauri/target/debug/bundle/macos/Talos Labs.app`. The installed application was not replaced. Changes remain uncommitted.


## ChatGPT transport, credential prompts and reviewed updates (2026-10-24)

the maintainer completed a fresh ChatGPT sign-in through the revised native flow. It uses a private atomic OAuth file (0600, directory 0700), not repeated interactive Keychain reads. Legacy migration disables Keychain interaction and records its first attempt. Concurrent Keychain cache operations are serialized. No Mac password is requested or stored by this flow. OAuth lifetime and refresh remain controlled by OpenAI.

Live evidence found two further failures. A direct WebKit fetch failed at the network boundary. Native Responses returned HTTP 200 and response.completed, but its terminal output array was empty. The answer existed in streamed deltas and output_item.done. The default webview adapter now uses fixed-origin native HTTP streaming. Native watch and threat research retain streamed items and require the completion event before accepting them.

Verified locally:

- A real ChatGPT chat request used synthetic input, the production native transport and the production chat validator. HTTP 200, completion required, 240 reply characters, zero action intents. No credentials or response text were logged.
- A real ChatGPT watch request passed the production verdict validator. A subsequent expired-token refresh returned HTTP 200 and the watch verdict passed again. One earlier refresh attempt timed out. It preserved the sign-in and the later retry succeeded without another sign-in or Mac password.
- Core 1,155 and desktop 1,963 tests pass. Both typechecks pass. The final native suite has 739 passing tests and 14 ignored tests. Clippy with warnings denied passes. Two 500 ms fake-helper tests failed during a concurrent release build. The helper suite passed on its own, then the complete suite passed with two test threads after the build finished. No test limits were changed.
- Four update review flows each in Chrome and WebKit pass at 900 × 600 and 1512 × 900 in both schemes. Review does not install. Consent starts off, cancel grants nothing, apply shows verified completion in the fixture, and revoke removes approval. There are no serious or critical axe violations, horizontal overflow or runtime errors.
- Eight guidance flows each in Chrome and WebKit pass. Four advisory and threat-watch flows in WebKit pass, including stale refresh, evidence and partial coverage. The earlier focused UI run has 25 passing tests across streaming, grouping, threat watch and updates.
- The actual native read-only update preview maps Homebrew Node.js 24.6.0 to 26.12.0. It labels nvm and app or project installations for separate action. No host software was upgraded. Automatic consent remains off.

The updater supports reviewed Homebrew core Node.js and PHP formulae. Plans are native, single-use and expire after five minutes. It rechecks the installed version and target, preserves pins, verifies the installed target and rescans advisories. Fake installer tests cover changed plans, cancellation, failed verification, expiry, major-version limits and revocation. Opt-in automatic consent lasts 30 days, checks at most daily while the app runs, and cannot authorize a major-version change or renew itself. Current consent is checked immediately before execution. Homebrew can update dependencies. Other managers, app runtimes and incident recovery remain separate actions.

Live research validation found that one unobserved citation caused all five incidents to be rejected, although four passed. Report construction now omits failing incidents individually, replaces the model summary with a code-authored count and adds an explicit coverage notice. All displayed incidents still pass the original checks. An all-invalid run remains rejected. The regression test covers mixed source provenance and bounded UTF-8 coverage. A subsequent live web-search run passed the production report validator with nine incidents. It used public sample names only and changed no threat-watch settings. This verifies transport, source provenance and output validation, not the truth of every model claim.

A release app was built locally, backed up and installed at `/Applications/Talos Labs.app`. The installed executable matches the build. The app, talos-ai and talos-local pass strict signature checks. The previous app is at `/tmp/talos-iteration-native/previous/Talos Labs.app`. Signing is ad hoc. After the maintainer unlocked the Mac, the installed chat returned two real answers. The initial turn timed out; its inline retry succeeded and the next turn succeeded. The second answer completed across a trip to Software and back. Native update review at 900 × 600 showed the 24.6.0 → 26.12.0 Homebrew target, major-version notice, seven separate installations and an unchecked automatic-consent option. Cancel closed it and native consent remained off. The window was restored to 1100 × 760. No Mac password dialog appeared during these checks. This entry does not claim a completed Homebrew install, absence of provider timeouts or broad model accuracy.

Evidence is in `/tmp/talos-native-chat-live.log`, `/tmp/talos-native-watch-live-final.log`, `/tmp/talos-chatgpt-refresh-diagnostic.log`, `/tmp/talos-native-update-preview.log`, `/tmp/talos-iteration-all-js-tests.log`, `/tmp/talos-iteration-native-tests-final.log`, `/tmp/talos-updates-{chrome,webkit}/`, `/tmp/talos-guidance-{chrome,webkit}-final/` and `/tmp/talos-iteration-native/`. The live chat harness is `qa/chatgpt-live.ts --run`. The opt-in native test `live_chatgpt_web_research_passes_production_validation` verifies live research with public sample input. The update browser harness is `qa/software-updates.ts`, with `--webkit` for WebKit. No hosted CI was run. Source changes remain uncommitted.


## Simpler Settings and safe update guidance, 24 October 2026

Settings now keeps common controls visible and puts downloaded local AI and developer tools in a closed Advanced section. Those tools mount only when Advanced opens. Links to local-model setup open both disclosures. Watch coverage, file-check options, privacy explanations, activity-log tools and build details are closed by default. File detections, action confirmations, missing detection rules and incomplete scan coverage remain visible. Long incident-response citations sit under Why this step.

The Malwarebytes screenshot exposed an attribution error. Derived unsigned, hidden-path and label alerts could select the first new start-up row, even when a different program caused the alert. Native Details now associates each row with its exact derived signals. The UI refuses to offer a stop or move when it cannot match the alert to a row. Verified Malwarebytes components show Keep Malwarebytes running. No broad alert is acknowledged by that screen.

The native action boundary also rejects stop and move plans for Malwarebytes components that pass strict code verification against an Apple-anchored requirement, team GVZRY6KDKR and one of three fixed Malwarebytes identifiers. The executable name alone grants no trust. Apply repeats the check. This guard applies to heuristic start-up actions. It does not suppress scanner file-signature detections.

Update reviews now say what Talos can do, ask the person to save work and offer Update Node.js when a supported copy is available. Automatic updates remain opt-in under their own disclosure. Separate project versions get three steps and Copy update instructions. The handoff includes versions and paths for the helper. Technical details remain closed even when all eight copies require help. Incident recovery keeps its separate guidance before opening affected software. No nvm version is replaced or removed by this change.

Verification:

- Core: 1,155 tests pass. Desktop: 1,969 tests in 154 files pass on Node 22. Both typechecks, including QA, pass.
- Native: 742 tests pass, 15 opt-in tests ignored. Rust formatting and all-target Clippy with warnings denied pass.
- The explicit installed-Malwarebytes test passes. It verifies the real agent's signature and confirms that a native stop preview returns InvalidChoice. It never applies a stop action.
- Chrome and WebKit each pass six protection/settings flows and eight update flows. Sizes include 900 x 600, 1100 px and 1512 px. Tests cover closed default sections, reachable advanced tools, confirmed fixture actions, supported update consent and eight manual-only nvm copies. No runtime errors, horizontal overflow or serious/critical axe findings.
- Four additional advisory and threat-watch flows pass in Chrome, including retained findings after incomplete coverage.

Browser evidence is under `/tmp/talos-simple-settings-{protection,updates}-{chrome,webkit}` and `/tmp/talos-simple-settings-advisories`. Native evidence is `/tmp/talos-simple-settings-rust-full.log`, `/tmp/talos-malwarebytes-native-guard.log` and `/tmp/talos-simple-settings-clippy.log`. Browser update and detection results use fixtures. They do not prove a real software update or general malware-detection efficacy.


The optimized universal bundle was backed up and installed at `/Applications/Talos Labs.app`. App and both helpers pass strict code-signature verification and contain arm64 and x86_64 slices. The executable matches the bundle, SHA-256 `ea331aa92f04fbb176e9a631c708553139eb980b926a06954c3a991ab3672739`. Bundle size is 45.03 MiB. The backup is `/tmp/talos-simple-settings-native/previous/Talos Labs.app`. Signing remains local and ad hoc.

Native verification at 900 x 600 confirms closed Settings defaults and reachable Advanced tools. The actual Node.js review shows eight copies, three handoff steps, Copy update instructions and closed Technical details. No install action is offered for those copies. Done closes the review. Native watch settings and update consent are identical before and after these checks. The window was restored to 1100 x 760. No real program was stopped and no host software update was run. Evidence is under `/tmp/talos-simple-settings-native/`, including native accessibility snapshots and screenshots. The build log is `/tmp/talos-simple-settings-build.log`.


## AI request recovery, 24 October 2026

The reported conversation has a successful ChatGPT call at 19:25:58 UTC (6,786 ms), then provider_unavailable at 19:26:50 UTC (35,295 ms). The old release recorded no HTTP status, response error or request ID for that failure. Its exact upstream cause cannot be established from that record. A fresh synthetic request passed through the original native transport before changes. The connection was usable at the time of this audit.

Confirmed app defects and corrections:

- Chat waited for socket EOF after response.completed. A stalled or broken connection after completion could fail a complete reply. Chat now ends and validates at the completion event and releases the reader. Native HTTP streaming and the buffered watch/research transport also finish at parsed SSE terminal events. Missing completion still fails closed.
- A temporary HTTP, connection or stream error latched the whole provider as unavailable. Chat now retries once before any reply text arrives, within the original 90-second deadline. Transient failures do not invalidate the sign-in or block later questions. Authentication and usage limits retain their distinct handling. Partial output, failed validation and cancellation are never automatically replayed. Longer numeric Retry-After values prevent an immediate retry.
- Ignore this one and a named finding depended on model interpretation. Talos now asks which finding locally and resolves an exact headline to the existing leave-alone confirmation. This works with AI unavailable and survives navigation. It never accepts a finding until the person confirms.
- Temporary renewal failures also latched the provider off. They now fail the current request without blocking later ones. Stop and the same 90-second deadline apply while waiting for native renewal. The native exchange retains its own timeout and credential-rotation handling. This adds no automatic replay of an OAuth refresh.
- Release diagnostics were absent. Native chat now keeps the last 20 connection records in private ai-requests.json. Records contain timestamps, endpoint, phase, status, request ID, duration, byte count, terminal kind and bounded error categories. They contain no prompts, answers, credentials, file names or device names. The file has mode 0600. Clearing the activity log also removes it.

Validation:

- Desktop: 1,980 tests in 154 files pass on Node 22. Targeted chat/transport tests cover completion with an open connection, one bounded retry, no partial replay, cancellation during backoff, server retry delays, usable follow-up requests and offline finding selection with confirmation.
- Native: 746 tests pass, 15 opt-in tests ignored. The fake peer test fails on a second read after completion. Separate tests cover the buffered background path, response caps, split CRLF frames, text that merely mentions response.completed, diagnostic redaction, retention and private permissions. Formatting and all-target Clippy with warnings denied pass. Core, desktop and QA typechecks pass.
- Chrome and WebKit each pass eight guidance flows in both schemes at 900 x 600, 900 x 850, 1100 x 760 and 1512 x 900. A local choice survives Software and back while the AI is unavailable. Its final confirmation remains visible. No runtime errors, horizontal overflow or serious/critical axe findings.
- Two live synthetic ChatGPT requests through the revised native transport return HTTP 200, parsed completion and valid production chat results with no action intents. Native durations: 7,069 and 4,984 ms. These samples verify the changed transport, not long-term provider availability. Safe native diagnostics match both completions and the on-disk file is 0600.

The retry boundaries follow the transient-error guidance in the [official OpenAI TypeScript library reference](https://developers.openai.com/api/reference/typescript). Talos uses one retry within its existing time budget and does not replay a partially delivered answer.

Evidence: /tmp/talos-ai-stability-desktop-full.log, /tmp/talos-ai-stability-rust-final.log, /tmp/talos-ai-stability-clippy-final.log, /tmp/talos-ai-stability-types-final.log, /tmp/talos-ai-stability-live-{before,1,2}.log and /tmp/talos-ai-stability-{chrome,webkit}/.


The final universal app (45.11 MiB) is installed at `/Applications/Talos Labs.app`. The bundle, app and both helpers pass strict signature checks and contain arm64 and x86_64 slices. The installed executable matches the build, SHA-256 `ffa2a8b2d82315a8599270fd991185320a4ef5b89271d98416538e6b666d74a5`. The backup is `/tmp/talos-ai-stability-native/previous/Talos Labs.app`. Signing remains local and ad hoc. No source commit or push was made.

The installed app reproduced the screenshot sequence with ignore this one, a detour through Software and back, then Your last backup is over a week old. It reached the leave-alone confirmation with zero model calls. The confirmation was not applied. At 900 x 600, a live read-only FileVault question completed in 5,382 ms while Software was open. Its answer remained visible on returning to Guide. The corresponding native request records HTTP 200, parsed completion, 5,371 ms and no transport error. Watch settings and update consent match the pre-test values. The window is restored to 1100 x 760.

Native evidence is under `/tmp/talos-ai-stability-native/`: local-prompt-ax.json, local-choice-ax.json, local-choice-900.png, native-chat.json, native-chat-ax.json and native-chat-900.png. The final packaging log is `/tmp/talos-ai-stability-build-final.log`. This verifies the changed paths on this Mac. It does not establish long-term provider or network availability, or retroactively identify the original upstream error.

## Security assistant review, 25 October 2026

Three specialist reviews covered native security, product design and the next assistant architecture. The capability inventory, primary sources and proposed delivery gates are in [AI-SECURITY-ROADMAP](../design/AI-SECURITY-ROADMAP.md).

Changes verified:

- File enumeration and no-follow entry checks use the validated directory descriptor. A deterministic regression opens a scratch directory, replaces its path with a symlink to another directory, and verifies that enumeration stays on the original directory. Lazy iteration preserves cancellation and walk limits. The descriptor is close-on-exec.
- Home distinguishes first run, collection, failures, active changes and finished review. Zero pending fixes keeps unresolved checks visible. The status names settings coverage separately from file and software checks.
- The authored chat opening no longer says Nothing to fix right now when unknown or review checks remain. Tests cover all-unavailable results, mixed coverage, set-aside items and the complete-result wording.
- File checker status describes readiness separately from the last scan. Missing setup opens its requirements and moves keyboard focus to the disclosure. The scan remains disabled, and neither the handoff nor status read invokes a scan or model.

| Check | Result |
|---|---|
| Core tests | 1,155 pass in 96 files. |
| Desktop tests | 1,984 pass in 154 files. |
| Native tests | 747 pass. Fifteen opt-in tests remain excluded. |
| Types and native checks | Core, desktop and QA typechecks, all-target Clippy with warnings denied, and rustfmt pass. |
| Production web build | Passes. Vite retains the existing chunk-size warning. |
| Guided workspace | Eight cases per engine pass in Chrome and WebKit, both schemes, at 900 x 600, 900 x 850, 1100 x 760 and 1512 x 900. |
| File response and setup | Six cases per engine pass in Chrome and WebKit, both schemes, at 900, 1100 and 1512 px. Existing stop, move, restore, monitoring and model setup confirmations remain covered. |
| Unknown coverage and setup handoff | Twelve cases pass across Chrome and WebKit. They verify the main chat and overview, disabled scanning, opened requirements, keyboard focus, no horizontal overflow and no serious or critical axe findings. |
| Diff | git diff --check passes. |

Evidence is under `/tmp/talos-review-20261025-*`. The `tests.log` records the core suite. `desktop-final.log`, `types-final.log`, `native.log`, `clippy.log`, `fmt.log` and `build-final.log` record final checks. The `guidance-{chrome,webkit}/`, `protection-{chrome,webkit}/` and `status/` folders hold browser results and screenshots. The focused status script is `/tmp/talos-review-20261025-status.mts`.

Browser checks use demo adapters. Native tests use their existing fixtures and scratch files. This pass did not measure malware detection efficacy, run live model comparisons, test prevention extensions or install a new app bundle. The installed app and Mac security settings are unchanged. Hybrid routing, scanner sandboxing, execution blocking and verified host isolation remain proposed work. Changes are uncommitted.

## Five further security assistant iterations, 25 October 2026

the maintainer requested at least five additional review cycles. Each uses cybersecurity, design and product strategy agents. Earlier uncommitted work is preserved. The shared browser check is `apps/desktop/qa/security-assistant.ts`. Its `--iteration` option selects a completed cycle. The roadmap records each product decision under Five iteration review.

### Iteration 1 File monitoring coverage

Dropped events could leave a coverage gap that a successful focused scan then cleared. The monitor now forces a full reconciliation after a gap. Queue mutation, event generation capture and gap clearing use the same lock, so an event arriving during a scan cannot be hidden by its completion. Incomplete or cancelled scans retain the gap.

Home now shows a compact Downloads monitoring row. It distinguishes off, on, paused, missed files, errors and unavailable status. Review settings opens and focuses file protection. This row stays hidden when the feature is locked.

Validation: six native monitor tests and thirteen focused frontend tests pass. Desktop and QA types pass. Chrome and WebKit each pass six layout flows covering four monitor states, both schemes and 900, 1100 and 1512 px. They verify the Settings handoff, focus, overflow and serious/critical axe results. Evidence: `/tmp/talos-five-cycle1-*.log` and `/tmp/talos-five-20261025/iteration-1-*`.

### Iteration 2 Software threat scope and freshness

Software inventory repeated the pathname race found in file enumeration. Its entries and type checks now use the validated directory descriptor. Linked or special entries and enumeration failures leave an explicit inventory gap. Sorting and the 8,000-visit bound remain.

Home now separates disabled research, research with no report, a saved report, stale evidence and a failed latest attempt. It shows the saved report's original timestamp, or the last attempt when no report exists. Relevant research stays visible with its relevance qualification. Disabled research creates no stale-data alert. The review action opens and focuses Internet threat watch in Software.

Validation: two native inventory tests pass, including a deterministic path-swap fixture. Fifteen focused ThreatWatch tests and desktop TypeScript checking pass. Chrome and WebKit each pass six layout flows across six research states, both schemes and all three design widths. Timestamps, disabled-state alert behavior, route focus, overflow and serious/critical axe checks pass. Evidence: `/tmp/talos-five-cycle2-*.log` and `/tmp/talos-five-20261025/iteration-2-*`.

### Iteration 3 Local AI and cloud privacy

The Ollama route now rejects explicit cloud tags and model metadata that advertises a remote model or host. It rechecks the selected model immediately before sending a prompt, bounds metadata and reply reads to 1 MiB, refuses malformed or missing metadata, and checks cancellation before the chat POST. A locally served model name can no longer be treated as proof of local inference. The local server remains trusted to report its configuration truthfully.

A separate regression reproduced local chat history reaching a remote request when licence activation shared its millisecond. History now starts strictly after that activation boundary. The before-fix regression failed with the local question and answer in the outgoing history. It passes after the change.

Cloud connection failures retain their normal recovery action and offer Review local AI. This opens the existing setup controls without changing provider or starting a download. The status explains that check-up and Guide me still work.

Validation: forty Ollama adapter tests, 210 chat/state tests and four AI status tests pass. Typechecking passes. Chrome and WebKit each pass six layout flows for both cloud providers, both schemes and the design widths. They verify model setup navigation, unchanged provider selection, no download confirmation, overflow and serious/critical axe results. Evidence: `/tmp/talos-five-cycle3-*` and `/tmp/talos-five-20261025/iteration-3-*`.

### Iteration 4 Incident response and recovery

The native process action now persists its observed partial result when a later check fails. It returns the failure and leaves completion false. A regression verifies that a successful stop is not lost when subsequent file verification rejects the action.

Failed move and restore actions retain their confirmation. Success focuses the observed result. Cancel returns focus to the action. A process preview is discarded after any stop attempt. Failure focuses Check running programs and requires a fresh preview.

Validation: six native process tests and eleven focused frontend tests pass. Chrome and WebKit each pass six response-recovery layout flows. The first fixture move fails, retry succeeds, restore focuses its result, the first stop consumes its plan and fails, and a fresh plan succeeds. No runtime errors, overflow or serious/critical axe findings. Evidence: `/tmp/talos-five-cycle4-*.log` and `/tmp/talos-five-20261025/iteration-4-*`.

### Iteration 5 Integrated local status and provider boundaries

Home adds Protection status. The same local answer handles the typed forms Protection status, am I protected? and What is protecting my Mac? It works without a plan or available model. It reads existing statuses only. Each asynchronous source has an independent five-second deadline. Missing and failed evidence remain unavailable. Separate timestamps, incomplete coverage, test files, current advisory matches and retained evidence stay distinct. The answer and command echoes are excluded from later model conversation history. During presentation it uses the evaluated result. During a rescan it retains the saved result and its original date.

A regression also reproduced a queued local request resuming on cloud after licence activation. That queue is now stopped before provider relabelling. The visible question remains available to resend. The before-fix test observed an extra explainer call. The revised provider tests reject it.

Integration found two UI issues. Passive monitoring and research rows added live regions during check-up progress. They now remain passive; research problems keep their alert semantics. WebKit also exposed low contrast from navigation's disabled opacity. Disabled labels now retain the secondary text colour.

Validation: seven helper tests cover independent timeout and failure, paused/first-run watch states, conflicting native licence state, stale research dates and private-data omission. Hook tests verify zero model or action calls, pre-check-up use, presentation/rescan results and exclusion from later cloud history. Home tests cover the action and busy state. Chrome and WebKit each pass six status layout flows in both schemes and all three widths. These cover gap/stale evidence, typed questions, missing setup and default-off controls. No runtime errors, overflow or serious/critical axe findings.

### Final verification

| Check | Result |
|---|---|
| Core tests | 1,155 pass in 96 files. |
| Desktop tests | 2,029 pass in 156 files. |
| Native tests | 751 pass. Fifteen opt-in tests remain excluded. |
| Types | Core, desktop and QA typechecks pass. |
| Native static checks | All-target Clippy with warnings denied and rustfmt pass. |
| Production web build | Passes. The existing bundle-size warning remains. |
| Five iteration browser checks | 60 layout flows across Chrome and WebKit, both schemes and 900, 1100 and 1512 px. Each flow includes its cycle's state cases. |
| Integrated guidance and file response | Eight guidance and six protection/setup flows per engine pass. |
| Diff | git diff --check passes. |

Final logs use `/tmp/talos-five-final-{tests,native,types,clippy,fmt,build}.log`. Per-cycle browser results and screenshots are under `/tmp/talos-five-20261025/iteration-*`. Integrated browser evidence uses `/tmp/talos-five-{guidance,protection}-{chrome,webkit}/`. The harness is documented in `apps/desktop/qa/README.md`.

Browser results use demo adapters. Native tests use fixtures, scratch files and controlled child processes. No host scan, account connection, package update, model download or installed-app replacement was performed. These results do not measure malware efficacy, hardware performance or prevention extensions. Hybrid routing, execution prevention, scanner sandboxing and verified host isolation remain proposed. Source changes are uncommitted.

## Four long-tail security assistant iterations, 25 October 2026

The next owner request asked for at least four further cycles. Cycles 6 through 9 each received security, design and strategy review. Earlier source changes remain intact. The shared browser harness accepts all nine cycle numbers. The roadmap records current changes separately from proposed delivery gates.

### Cycle 6 Evidence ordering and active work

Deferred native replies reproduced two stale-state defects. Home's file alert accepted an older success or failure after a newer reply. Protection status also blocked a fresh request after its report or provider changed. Request ordering now protects the alert. The authored answer has a report/provider/entitlement owner that changes across a new transcript or unmount. A fresh request can replace old pending work. Late answers cannot land in the new transcript.

File protection's native busy state covers scanning, updates, file actions, process checks and monitoring. Protection status now names active work separately and labels earlier scan details as the last saved check.

The before-fix chat regressions rejected a fresh request after both report and provider changes. Both now pass. The full hook suite has 144 tests. Four detection-notice tests cover stale success, stale failure and unmount without actions. Eight helper tests cover active-work wording, deadlines, unavailable evidence and privacy. Chrome and WebKit each pass six active/saved-state layout flows.

### Cycle 7 Interrupted response and restart

A scratch regression reproduced a crash after a restore rename but before its final state write. Restart previously returned Detected. Recovery now retains RestorePending intent and returns Restored only after verifying original identity/content and the absence of the held copy. A restore before rename stays MovedAside. A changed original stays Partial. All 24 focused native protection tests pass; the completed-restore case failed before the fix.

Settings reloads saved status after failed actions, including when no notification arrives. Failed stops no longer claim no program was stopped. They show and focus saved incomplete results, counts and remaining uncertainty. The consumed plan is discarded and another stop needs a fresh preview. Twelve initial protection tests pass, including an error after partial persistence with no change event. Chrome and WebKit each pass six flows through failure, navigation, saved partial evidence and a new confirmed stop. These flows were repeated after the final read-lifecycle change.

### Cycle 8 Async readiness and retry privacy

A delayed readiness check could resolve available after its provider session retired. State updates were guarded, but direct return values and concurrent waiters were not. Retired or unmounted sessions now return helper_unavailable. A queued fresh check revalidates ownership before creating an explainer. The old-result regression failed before the fix. Fifteen readiness tests pass, including concurrent callers and same-provider model-session changes.

The visible retry action also captures provider, model settings, AI switch, entitlement, probe session and failure context. It checks that owner after the awaited probe. Retired checks cannot resend on another route, disable new controls or show old errors. Ten connection-status tests pass, including normal same-owner recovery, owner changes, stale rejection and unmount. Both browsers pass six flows for two cloud providers, explicit AI opt-out, local status with AI off and zero chat calls.

### Cycle 9 Invalid time and degraded reads

Home could throw RangeError when a saved research timestamp could not be converted to ISO. It now parses dates defensively, preserves the report and relevance, and labels invalid or future time unavailable. Enabled old or uncertain reports need refresh. Eighteen focused research UI tests pass, including invalid, future and offset dates.

Native advisory and research age checks truncated negative fractions of a second to zero. Fixed-time tests reproduced a timestamp 500 ms in the future being accepted as fresh. Native comparisons now reject future timestamps before rounding. The two before-fix regressions pass after the change. Advisory tests pass 18 cases; research tests pass 21, with two opt-in live cases excluded.

File Settings coalesces overlapping reads and binds them to an adapter lifetime. Each read has a five-second deadline. Failure preserves evidence with a visible warning and Reload file status. Verified native action return values survive a following read failure, close the confirmation and focus the outcome. Reload cannot repeat the action. Sixteen protection UI tests cover timeout/reload, coalescing, replaced adapters and a successful move followed by a failed read. Both browsers pass six flows covering malformed/future research and recovery from a lost file notification and failed post-move read.

### Final verification

| Check | Result |
|---|---|
| Core | 1,155 tests pass in 96 files. |
| Desktop | 2,052 tests pass in 156 files. |
| Native | 756 tests pass. Fifteen opt-in tests remain excluded. |
| Types and static checks | Core, desktop and QA typechecks, all-target Clippy with warnings denied, rustfmt and git diff --check pass. |
| Production web build | Passes with the existing bundle-size warning. |
| Four cycle browser checks | 48 layout flows across Chrome and WebKit, both schemes and 900, 1100 and 1512 px. Each includes its cycle's state cases. |
| Integrated guidance and protection | Eight guidance and six protection/setup flows per engine pass. |

The final regression logs are `/tmp/talos-tail-final-{tests,native,types,clippy,fmt,build}.log`. Per-cycle logs use `/tmp/talos-tail-cycle{6,7,8,9}-*.log`. Browser screenshots and results are in `/tmp/talos-tail-20261025/iteration-{6,7,8,9}-*`. Integrated evidence is in `/tmp/talos-tail-{guidance,protection}-{chrome,webkit}/`.

Browser models, incidents and actions use demo adapters. Native recovery and process tests use scratch data and controlled children. No live model, host scan, package update, credential operation, model download or installed-app replacement was performed. The installed app remains unchanged. These checks do not establish malware efficacy, hardware qualification or general prevention. Operation IDs, interrupted-scan persistence, route receipts, task-based hybrid routing and verified host isolation remain proposed. Changes are uncommitted.

## Four further long-tail security assistant iterations, 25 October 2026

The repeated request received four more cycles, numbered 10 through 13. Security, design and strategy agents reviewed each cycle. Each fix follows a reproduced failure. The roadmap distinguishes the resulting behavior from future native deadlines, scan checkpoints, incident history and hybrid routing.

### Cycle 10 Store size and unavailable controls

A 900-record fixture reproduced a writer/reader mismatch. The writer could save more than the loader's old 4 MiB limit. Both now use a 64 MiB resource ceiling. The loader limits actual bytes as well as metadata size. Bounded serialization rejects an oversized write before replacement. A regression verifies that the old store remains byte-for-byte intact and readable. All 26 focused protection tests passed at this cycle.

Unavailable file status now disables rule updates, folder changes and enabling monitoring. Stop, Reload and turning off monitoring last known to be enabled remain available. The verified move result survives its failed status read. The 17 protection UI tests passed. Browser fixtures verify the uncertain controls, monitoring off and recovered reads without another move.

### Cycle 11 Readiness polling and connection deadlines

Deferred probes reproduced a timer backlog. Five ticks behind one pending request could run after polling stopped. Polling now skips pending work, concurrent fresh callers coalesce, and one fresh follow-up can wait behind a cached probe. Provider reset delays fit the signed 32-bit timer range. The total polling cap uses monotonic time. A clock-rollback regression verifies the cap.

The connection view ends its wait after ten seconds and offers Change AI. The underlying IPC is not cancelled. Its late result cannot resend a question. Same-owner completion permits another explicit manual check; changed owners remain ignored. Nineteen availability-hook and twelve connection-view tests pass. Browser tests hold fresh readiness indefinitely, advance time, inspect the timeout and verify unchanged provider selection with zero chat or connection-start calls. The timeout state is also checked with axe before navigation.

### Cycle 12 Update consent and stale approval

A fake-installer regression reproduced grant restoration when revocation reached `u64::MAX`. Saturation left the consent revision unchanged. Revocation now wraps to zero, so the reviewed apply cannot restore the revoked grant. A subsequent scheduled attempt fails approval without launching the fake installer again. Six update tests pass.

Deferred settings reads also reproduced an old approval reappearing after revocation. Request generations now reject those replies. Revocation is single-flight, shows pending state and retains the last known approval on failure. A successful read or revocation clears the prior error. Nine update UI tests pass. Browser fixtures cover failure, retry, disappearance of the approval and revisiting Software. Existing reviewed-update flows also pass.

### Cycle 13 Preserve and date process history

A same-identity rescan regression reproduced a saved partial stop report being replaced by an empty result. Detection refresh now retains that report only for the same original path, hash and native identity. A replaced identity clears its association. Both cases round-trip through the scratch store. The focused protection suite now has 27 passing tests.

Complete and incomplete process reports display a full date and time as saved observations. Invalid timestamps display time unavailable. Counts and uncertainty remain visible. The copy directs users to Check running programs for current evidence and states that programs can restart. The protection UI suite now has 19 passing tests. Browser fixtures preserve a three-day-old report across a demo scan, require a fresh preview and confirm a new result only after explicit stop confirmation. These are presentation checks. Native tests establish the identity behavior.

### Verification

| Check | Result |
|---|---|
| Core tests | 1,155 pass in 96 files. |
| Desktop tests | 2,065 pass in 156 files. |
| Native tests | 760 pass. Fifteen opt-in tests remain excluded. |
| Types | Core, desktop and QA typechecks pass. The final QA edit also receives a separate QA typecheck. |
| Native static checks | All-target Clippy with warnings denied and rustfmt pass. |
| Production web build | Passes with the existing bundle-size warning. |
| Four cycle browser checks | 48 layout flows across Chrome and WebKit, both schemes and 900, 1100 and 1512 px. Each includes its cycle's state cases. |
| Integrated browser checks | Eight guidance, six protection/setup and eight software-update flows per engine pass. |
| Visual inspection | Narrow light and dark timeout screens and the dated process result remain readable. |
| Diff | git diff --check passes. |

Final regression logs use `/tmp/talos-next-final-{tests,native,types,qa-types,clippy,fmt,build}.log`. Per-cycle logs use `/tmp/talos-next-cycle{10,11,12,13}-*.log`. Browser results and screenshots are under `/tmp/talos-next-20261025/iteration-{10,11,12,13}-*`. Integrated evidence uses `/tmp/talos-next-{guidance,protection,updates}-{chrome,webkit}/`. The updated harness accepts cycles 1 through 13.

Browser checks use demo adapters. Native tests use scratch data, fake installers and controlled children. No host scan, live model request, account operation, package update, model download or installed-app replacement was performed. These checks establish the tested reliability and UI behavior. They do not measure malware efficacy or hardware performance. Scan checkpointing, durable per-operation history, atomic consent/installer launch, automatic hybrid routing and stronger prevention remain proposed. Changes remain uncommitted.

## Unified security workspace, 25 October 2026

the maintainer reported hidden threat-watch controls, a false Connect AI prompt, scattered incident review and static controls. The conversation now stays beside one Review, Watch and AI panel. Main navigation has Guide, Security and Settings. Legacy file and software routes open their matching panel. Settings retains licence, privacy, app information and advanced setup.

### Behavior and regression coverage

| Area | Result |
|---|---|
| Watch controls | Mac watch, Downloads monitoring and internet research have visible switches beside their state. A paused Mac watch offers an explicit Resume action. Pending writes lock conflicting controls and keep the last verified setting. Failed writes show the saved state. Opening the panel starts no check or research. |
| AI status | Header indicators distinguish ready, disconnected, unavailable, off and unknown. Research checks its selected provider without changing chat. Connected research has no Connect AI prompt. The AI panel owns the account, Change, Disconnect, recovery and AI switch. |
| Incident review | Review holds file detections, grouped software matches and AI research cards. File responses and software update confirmations stay beside the chat. Cards retain severity, relevance, date, unverified exposure and indexed source actions. Missing saved checks remain explicit. |
| Async ownership | Five-second read deadlines expose uncertain file, software, research and provider state. Old file replies cannot replace newer evidence. Disconnect cleanup remains bound to the effective provider and model settings, including the free-account provider normalization. |
| Interaction | Radix tabs and switches use existing Mineral tokens. Keyboard tab changes keep focus on the selected tab. Detail and header links focus the panel. Clicking Review from a detail returns to the queue. Long source URLs wrap. Switch names and descriptions remain separate for assistive technology. |

The component regressions cover visible research opt-in without generation or sign-in, failed settings writes, missing reads, truthful status navigation, disconnect ownership, paused-watch resume and return from detail. Existing AI entitlement, profile, provider, update-consent and file-response assertions remain in force through the new routes.

### Verification

| Check | Result |
|---|---|
| Core tests | 1,155 pass in 96 files. |
| Desktop tests | 2,090 pass in 161 files. |
| Types and diff | Core, desktop and QA typechecks and git diff --check pass. |
| Production web build | Passes with the existing bundle-size warning. |
| Workspace browser matrix | Eight viewport and scheme cases per engine pass in Chrome and WebKit. Each covers eight workspace states. The 128 screenshots have no serious or critical axe findings, browser runtime errors, horizontal overflow or keyboard focus failures. |
| Guidance | Eight flows per engine pass. They cover model readiness, local guidance, grouped software review, draft retention and checklist behavior. |
| File protection and setup | Six flows per engine pass. They cover confirmed process stop, move and restore, monitoring, folder round-trip and fixture-only 2B/4B model setup. |
| Software updates | Eight flows per engine pass. They cover default-off consent, cancel, reviewed apply, revocation and manual guidance. |
| Earlier recovery cycles | Cycles 2, 3, 4 and 6 through 13 pass in both engines, with six viewport and scheme flows per cycle. These 132 flows retain evidence, local-AI handoff, opt-out, recovery and consent assertions. Cycles 1 and 5 were not rerun in this pass. |
| Visual inspection | Light and dark 900 px and 1512 px workspace, connected AI, paused watch and expanded research remain readable. |

Regression logs use `/tmp/talos-workspace-final-{tests,types,qa-types,build}.log`. Workspace screenshots and results are under `/tmp/talos-workspace-final-{chrome,webkit}/`. Integrated results use `/tmp/talos-workspace-{guidance,protection,updates}-{chrome,webkit}/`. Earlier-cycle evidence is in `/tmp/talos-workspace-cycles/`. A final strict QA typecheck covers the migrated cycle harness. The harness commands are in `apps/desktop/qa/README.md`. The current design contract is in `docs/archive/UI-REVIEW-HISTORY.md`.

These browser checks use demo adapters. No host scan, live model request, account connection, host package update or model download was performed. The installed app was not replaced. Native code did not change in this refactor. The earlier native results above are historical, not new runs for this UI. Remaining source changes are uncommitted.

## OS assistant refactor, 28 to 29 October 2026

the maintainer requested research, a refactor plan and three hours of implementation and QA. The three-hour work window was completed from 23:30:09 UTC to 02:30:09 UTC. [The research and plan](OS-ASSISTANT-REFACTOR.md) records primary sources and distinguishes public source from vendor claims. No public Ambient white paper was found. Its public Bridge does not include the capture client or complete memory graph.

### Implemented slices

- One bounded local retrieval contract supplies History and conversational recall. It projects authored security evidence, matches source, text, time and opaque references, and returns dated canonical citations. The reusable snapshot index bounds retained rows and query caching. Citation navigation opens one 50-row page and distinguishes retained events outside filters from missing events.
- Local recall works without a ready model. It returns six citations and explicit source and retention limits. Three complete recall exchanges remain in the in-memory transcript. Clear and adapter replacement retire displayed, cached and pending evidence. Local questions and answers stay outside automatic remote model history. History and recall share the same two-read pool and deadlines.
- Pasted-email review is a local, transient workflow. It bounds UTF-8 input and URL analysis. URL evidence removes userinfo, paths, queries and fragments. It does not activate pasted links, fetch content, open attachments, inspect a mailbox, save pasted text or call a model. Encoded MIME and pasted authentication headers remain explicit gaps. A closed native allowlist opens Apple or FTC guidance only after a click.
- The native tray has fixed History and Email Review tasks. One latest pending task survives an early wake event. The frontend subscribes before pulling and ignores retired replies. Wake bursts coalesce. The Tasks menu adds fixed in-app navigation through Cmd/Ctrl+K. Native dialog behavior, opener-specific cancellation and other-modal interlocks are checked in both browser engines.
- App signature coverage now requires a complete bounded inventory plus successful signature and quarantine-attribute reads. Signature-tool failures remain unchecked. An unsigned/unmarked finding still fails when other apps are incomplete. Old state without current inventory or quarantine coverage stays unknown. Counts from an incomplete inventory are lower bounds. Monitoring and Finder reveal retain validated candidates when the directory enumeration is complete. Copy no longer infers launch history or malware from a missing mark. Catalog version is 0.3.3.
- Review displays saved app counts and the observation date. App details lead to a full Mac check for refreshed app evidence. A settings-only recheck cannot imply a fresh signature assessment. A missing finding is unknown and offers the current Mac check, rather than defaulting to pass.

### Issues found during iteration

The initial long browser run passed 30 cycles per engine, then reached local midnight. Its “Today” fixture no longer contained the older file events that the harness expected. The failure logs are `/tmp/talos-os-memory-soak-{chromium,webkit}.log`. This was a fixture date assumption. Repeatability runs now pin fixture dates while measuring real elapsed time. Core and History regressions separately check calendar windows and retained citations outside date filters.

A later development-server run was interrupted by a source-triggered Vite reload. Its capture is `/tmp/talos-os-memory-date-fixture-chromium/failure.json`. Long runs now use the frozen production demo artifact at `/tmp/talos-os-assistant-session-build`, served on port 1644. The updated six-cycle recall run and one-page session smoke pass against that snapshot.

Repeated citation testing found two focus errors. Reopening the same event did not rerun lookup, while a background journal refresh could focus the row again. Each explicit citation opening now owns its lookup and one focus operation. The regression tests cover replay and focus preservation during a deferred refresh. The instrumented Chromium run at `/tmp/talos-history-focus-repro/result.json` completed 100 opens of the same citation with the correct row focused, zero failed cycles and no page errors. Both engines also passed the six-case 2,000-row capacity matrix after the fix.

An adversarial email URL exposed quadratic trailing-parenthesis trimming. The earlier implementation took 1.1 seconds at 8,000 unmatched closers and exceeded six seconds at 32,000 before it was stopped. The replacement counts once and slices once. The bounded 32 KB assessment took eight milliseconds in the Node reproduction. This is a fixture timing, not a general performance claim. A 30,000-character regression protects the parsing path. The UI also discloses its limited English phrase patterns.

The broad desktop pass exposed an existing test readiness race. The ThreatWatch test clicked Research now while its provider check still disabled the button. It now waits for connected state and an enabled button. Its focused tests pass. No product behavior was changed for that test failure.

Further adversarial input found a second email parsing slowdown. Repeated scheme punctuation made the previous regular expressions restart over the same suffix. A maximum-size input took about 800 ms in the Node reproduction. A linear token scanner reduced that fixture to about two milliseconds. A separate regression caught duplicated `www.` in redacted evidence. The displayed canonical host now appears once. Core and component checks cover the parser changes; fixture timings are not an efficacy or hardware benchmark.

Keyboard workflow QA found that Tasks focused an unnamed scroll container at its destination. The active panel now receives focus at its heading, while preserving a child-owned citation or recovery target. Explicit repeated task selection supplies a fresh route identity. Chromium and WebKit passed the Tasks matrix, including repeated History selection, modal cancellation and origin focus restoration.

The full matrix reproduced a WebKit ResizeObserver loop error while moving between narrow layouts. Instrumentation traced synchronous height changes inside the chat composer's resize callback. Width changes now coalesce into one animation frame. Cleanup cancels the pending frame and retired fields cannot resize. Thirteen focused composer/scroll tests pass. The instrumented 36-resize run at `/tmp/talos-resize-observer-repro-after.json` records no browser errors. The original failing capture remains at `/tmp/talos-resize-observer-repro.json`.

Seeded email property checks exposed a private URL query in a phrase excerpt that began midway through a long URL. Evidence context now expands to the full intersecting URL before redaction, sanitation and the 180-character cap. Regressions cover urgency, credentials, payment, command and security-setting phrases. A seeded batch of 750 generated cases plus an exact 32,768-byte input passed with no exception, overlong evidence, formatting controls or private URL canary. The report is `/tmp/talos-email-assessEmail-property-smoke.json`. Its timing samples vary and are not a throughput guarantee.

An async-owner audit found that repeated retired recall requests could leave unanswered question echoes in the transcript. The reducer now retains only the newest pending recall question, alongside three completed exchanges. Store writes also bound legacy cached transcripts. Regressions cover eight retired requests, preservation of ordinary chat and cleanup of an older cached transcript.

A later restore audit found that defensive app-summary and detail views did not protect the all-checks list or chat from an older saved pass. Report restoration now downgrades a TL-MAC-035 pass without complete coherent coverage to unknown before regenerating findings and score completeness. It does not rewrite the saved file or start collection. The numeric grade is not reduced for unknown coverage. Empty inventories accept an absent or zero quarantine count, but reject a present invalid count. Summary and loader bounds agree. Known failures remain visible. Forty focused store/summary tests pass.

Native review found that same-named apps in the system and user Applications folders shared one Watch member identity. Keys now combine a closed root namespace and JSON-escaped bundle name before the existing keyed digest. AppSet definition v2 quietly re-seeds legacy name-only baselines and preserves other guards. The first successful migration observation can absorb concurrent app changes. In-place replacement at an unchanged name and root remains outside this signal. Cycle, key-format, root-move and migration regressions pass.

The focused app test invocation included an existing read-only test of a system binary and an unsigned scratch file. Broad native runs excluded that test and two other host-signature tests. No host scan, opener or installed-app replacement was run. A research test with “live search” in its name only constructs JSON and checks fields. Source inspection confirmed that it made no provider request and read no credentials.

Actual dark-palette review uses the internal `data-theme="dark"` override. Dark OS preference alone intentionally keeps the default light palette. Frozen WebKit reproduction found 18 immediate contrast failures in 20 synthetic post-mount palette switches. Diagnostics showed a short backwards-fill transition holding the prior light foreground while root tokens were dark. After 100 ms the effect cleared, colors matched the dark palette and axe passed. The QA helper now suppresses transitions only while applying that synthetic override, flushes styles and restores transitions. It still verifies resolved foregrounds and runs the same contrast assertions. Twenty repeated frozen-build dark flows then passed. Product CSS did not change. Sustained-session runs alternate OS preferences and test the default palette policy, not the alternate dark tokens. Failure and settled evidence is retained at `/tmp/talos-os-webkit-dark-contrast-repro/`.

A native source and fixture trace found stable-prefix starvation in existing Watch app-signature work. Six new valid apps can require twelve tool runs against a shared ten-run cap. Repeated unaccepted cycles can check the same first five again while leaving the sixth signature absent. Normal retry exists, but it does not ensure fair progress. Later automatic acceptance or explicit rebaselining can absorb that unchecked member. This trace was not a new executable test. The remaining limit and proposed bounded progress/coverage work are recorded in the security model and next-release plan. No incomplete cache implementation was added.

The native debug app bundle built from the final frozen source and passed `codesign --verify --deep --strict`. The build used existing cached helper binaries and an override that rebuilt the production frontend without downloading or rebuilding those helpers. Production assets contain neither demo-call instrumentation nor demo licence keys. The locally signed 86.38 MiB bundle is not notarized. It was not launched or installed. Final evidence is `/tmp/talos-os-frozen-native-bundle-build.log` and `/tmp/talos-os-frozen-native-bundle-signature.log`.

The final broad run caught stale generated Watch fixtures after the last app-inventory label change. Re-emitting fixtures restored the parity checks; no product behavior changed for that failure. An oversized whitespace input also exposed missing email-limit feedback. The input handler now performs its bounded byte measurement without first trimming the entire paste. The message stays unmodified and over-limit review stays disabled. ASCII, whitespace and multibyte component cases cover the error and clear behavior.

### Final source checks

| Check | Result |
|---|---|
| Core tests | 1,229 pass in 100 files after fixture regeneration. |
| Desktop tests | 2,328 pass in 177 files on the frozen production source. |
| Native library and contracts | 768 library tests pass, with 13 ignored and three host-signature tests filtered. Non-ignored integration contracts pass. The two live integration tests remain ignored. After the final fixture regeneration, two serde and eleven Watch parity contracts pass again. |
| Types | Core, desktop and QA typechecks pass. |
| Native static checks | All-target Clippy with warnings denied and rustfmt pass. |
| Build and signature | Production frontend and local debug app bundle pass. Deep strict signature verification passes. The existing large-chunk warning remains. |
| Adversarial email | 751 seeded cases pass. Twelve component cases include input size, invalidation, no execution, transient state and guidance ownership. |
| History and recall | The 2,000-row capacity matrix and 100 repeated citation opens pass. Unit regressions cover calendar boundaries, clear/version ownership, bounded reads and abandoned questions. |
| Sustained sessions on final source | Chromium passes 124 flows over 3,605 seconds. WebKit passes 124 over 3,618 seconds. Both pass final clearing, recalled-evidence retirement and empty reopened email input. Runtime errors and external requests remain empty. Sampled DOM size stays at 323 nodes. |
| Final UI matrix and alternate palette | Tasks, email, recall, History, capacity and app-summary matrices pass on the frozen final build in both engines. The twelve suite/engine reports contain 192 screenshots, no recorded runtime errors or external requests, and no serious or critical axe findings. The synthetic palette helper also passes twenty repeated frozen-build WebKit cases after the transition setup correction. |

Core and desktop broad logs are `/tmp/talos-os-release-tests-after-fixtures.log` and `/tmp/talos-os-frozen-desktop-tests.log`. Types use `/tmp/talos-os-frozen-types.log`. Native fixture logs are `/tmp/talos-os-release-native-fixtures.log`; the 768-test broad native result was captured in the native audit tool session. Final production source hashes are recorded in `/tmp/talos-os-frozen-production-source.json`.

The final UI captures and result JSON use `/tmp/talos-os-frozen-ui-<suite>-<engine>/`. Their compact inventory is `/tmp/talos-os-frozen-ui-summary.json`. Intermediate 90-minute and 80-minute session plans were intentionally stopped after 74 and 59 cycles per engine to move QA capacity to the final source. Their `interrupted.json` files record the shorter observed duration. They are not completed-duration results.

An earlier frozen snapshot completed a sustained 105-minute run. Chromium passed 213 flows over 6,313 seconds; WebKit passed 212 over 6,301 seconds. Both kept 322 DOM nodes at the sampled steady state and passed final clearing, evidence retirement and empty reopened email input. Runtime errors and external requests stayed empty. The last sampled Chromium heap after garbage collection was 12.85 MB. This is an observation, not a leak-free guarantee. That snapshot predates later fixes, so it is supplementary evidence. Its results are `/tmp/talos-os-session-soak-{chromium,webkit}/results.json`.

A supplementary snapshot also completed seventy minutes: 144 flows per engine over 4,211 seconds in Chromium and 4,227 seconds in WebKit. Both passed final clearing with no runtime errors or external requests. It predates the final report-loader, invalid-count and email-feedback fixes. Results are `/tmp/talos-os-release-session-{chromium,webkit}/results.json`.

The final source run started at 01:20:53 UTC in Chromium and 01:20:52 UTC in WebKit. It ended at 02:20:58 and 02:21:09 UTC. Results are `/tmp/talos-os-frozen-session-{chromium,webkit}/results.json`. The final sampled Chromium heap after garbage collection was 12.71 MB. WebKit reports DOM measurements only. The production source manifest remained unchanged throughout the run. These measurements support the tested session behavior, not a general memory or hardware-performance guarantee.

Browser fixtures establish tested interaction and data-flow behavior. They do not measure detection efficacy, mailbox coverage, real native menu clicks or execution prevention. All edits remain uncommitted.

## Startup, Gmail and proactive assistance, 29 October 2026

the maintainer requested four hours of iteration on blocked startup, uneven spacing, account-connected email review and proactive assistance. The work window ran from 08:36:33 UTC to 12:36:33 UTC. the maintainer confirmed Gmail in a browser. [The updated research and plan](OS-ASSISTANT-REFACTOR.md#four-hour-follow-up-29-october-2026) records the design decisions and primary sources.

### Changes under review

| Area | Implemented behavior |
|---|---|
| Startup | Home shows measured collector progress. Navigation and Tasks remain available. Other screens expose the running check and Stop. A new check preserves the previous report. Duplicate chat progress announcements are suppressed. |
| Layout | AI settings use consistent padding, row gaps and recovery indentation. Compact headers use two rows through 1,000 px. Header QA checks the bounds and overlaps of each visible control, including Back and status badges. |
| Gmail | A native Desktop OAuth flow uses the system browser, PKCE, state and a bounded loopback callback. The picker reads metadata only. Selected and recent-message reviews read at most ten inbox messages. No message is sent, moved, deleted or marked read. |
| Local email review | Supported MIME text is decoded with bounded bytes and depth. HTML remains detached. Link targets stay inactive. Unsupported decoding, omitted alternatives, truncated text, attachment gaps and sender-authentication limits remain explicit. Decoded text cannot impersonate MIME metadata to suppress checks. |
| Automatic inbox review | The default is off. Once enabled, local checks run at launch and fifteen-minute intervals while Talos runs. Notices retain bounded headers and detector labels in memory. The Guide gets counts, time and coverage only. A notice opens its selected-message review. |
| Email AI | A separate task previews exactly four fields and at most 12 KiB of serialized input per message. Remote sharing requires a separate choice for the current excerpts and provider. A manual batch runs at most five messages in sequence. Exact evidence quotes are validated. No tools are available. |
| Security briefing | Authored suggestions combine current source coverage and counts. Optional AI receives four closed source states and source-specific nullable counts. It receives no report, profile, names, paths, products, timestamps, history or email. |
| Async ownership | One shared background AI slot gives person requests priority. Stalled aborts produce a bounded retryable handoff failure. Provider, evidence and clear revisions retire old work. Gmail Stop, opt-out, disconnect and controller shutdown retire queued or pending reads. |

### Issues found and corrected

The first broad UI run found tests that still expected Settings and task navigation to be disabled during a check. The new behavior keeps those routes available. Those assertions now verify accessible progress and navigation. The same run exposed duplicate progress announcements from the hidden checklist and new Home status. Home now owns startup progress announcements while chat remains available for questions.

Visual review found that a header could clip Back around 860 px despite having no document overflow. The two-row compact breakpoint now extends through 1,000 px. The layout harness checks the bounds and pairwise overlaps of all visible header controls.

The native capability audit found newly registered Gmail commands missing from the main window's permission list. All eight commands now have matching registration and main-window capability entries. The watch window has none. Native guards also require the main window.

MIME review found that the selected HTML representation could inherit truncation from an unused plain-text alternative. Coverage now follows the chosen representation. Charset and API-wrapper tests cover strict UTF-8, Windows-1252, ISO-8859-1 and single base64url decoding. Local HTML truncation now reaches both selected-message and batch warnings. Artificial encoding markers are no longer inserted into reviewed mail text.

A delayed Gmail connection-status read could leave its setup state waiting without recovery. The view now stops waiting after ten seconds and offers an explicit retry. The shared coordinator coalesces retries behind the same pending native read. It does not create repeated credential prompts. A held-status regression verifies timeout, retry and eventual connection.

The mailbox coordinator could leave an old queued scan eligible after opt-out. Cancellation now advances the queue generation and rejects that queued work. A held-read regression verifies that no old queued scan starts after cancellation. A separate controller regression checks stop, late completion and restart without overlapping native scans.

Native review found synchronous Gmail status and disconnect commands reaching Keychain. Those operations now run on blocking workers. Cancellation revisions advance before dispatch, and cancellation lock waits stay off the command thread. Removal uses an off-thread commit barrier. An injected held-operation test defines the commit-before-cancel boundary and verifies that a completed commit reports connected rather than reporting cancellation while keeping a credential.

A confirmed Gmail API 401 could leave the native connection marked as connected after the UI requested sign-in. Active-account cleanup now removes the stale credential and advances the account revision. Permission, quota and temporary provider failures preserve it. Injected cleanup tests cover stale generations and removal without accessing Keychain.

### Completed checks

| Check | Result |
|---|---|
| Core tests | 1,271 pass in 102 files. |
| Desktop tests | 2,461 pass in 189 files. The earlier broad run had 2,459 tests before the final connection-retry and demo-instrumentation checks. |
| Native library and contracts | 806 library tests and all non-ignored integration contracts pass. The all-target run totals 852 passing tests across 25 test binaries, including examples with no tests. Fifteen tests remain ignored. All 34 focused Gmail native tests pass again after the final sanitation change. |
| Types and static checks | Core, desktop and QA typechecks pass. Rust formatting and strict all-target Clippy pass. The Gmail refresh-token name is refused by all webview secret operations. |
| Adversarial email probe | 2,000 seeded inputs produced 4,000 assessments across pasted and trusted decoded modes. URL budgets, unique indicators, evidence length, control sanitation and query-canary redaction hold. MIME-looking lines cannot disable decoded-mode checks. The largest input was 32,750 bytes. |
| Final assistant layout | Chromium and WebKit each pass 67 screen checks with no axe findings, runtime errors or external requests. Header bounds, startup navigation, Stop and AI recovery spacing are included. |
| Gmail browser review | Eight viewport and theme cases pass per engine. The picker, selected-message assessment, batch, clear and inert HTML resources are covered. |
| Email AI browser review | Both engines pass exact preview, no task before consent, Stop, discarded late output, retry and provider-change consent reset. |
| Security briefing browser review | Both engines pass automatic perspective, closed source-chip navigation, cached return, 390 px layout, axe, opt-out and the authored review action. No email, mailbox or general-chat request is triggered. |

The adversarial probe is `/tmp/talos-four-hour-email-property.mts`; its result is `/tmp/talos-four-hour-email-property.json`. Synthetic Node timing ranged up to 9.52 ms in this run. These fixture timings are not an efficacy, throughput or hardware-performance guarantee.

The final browser artifact is `/tmp/talos-os-final-frozen-dist`, built at 10:49:00 UTC. The email, consent and initial instrumented Gmail suites used the preceding `/tmp/talos-os-final-qa-dist` build at 10:45:35 UTC. A later asset check found that the earlier metadata described newer source than its generated JavaScript. The earlier bundle lacks the empty-source fallback; the final bundle includes it. Those earlier results are supplementary. Layout, briefing and the later instrumented session checks use the final artifact. The email, consent and automatic-review suites were rerun successfully on that same final artifact. Their results use `/tmp/talos-os-final-exact-{email-review,email-ai-consent,gmail-background-review}-{chromium,webkit}/`. Its `build-metadata.json` records the dirty source snapshot and selected product hashes. The native source manifest is `/tmp/talos-four-hour-final-release-source.json`. Native-only threading and sanitation changes do not change that frozen browser artifact.

### Packaged app

The final release app built from the frozen production source and passed `codesign --verify --deep --strict`. The bundle is 21.94 MiB and uses the local ad-hoc signature. It is not notarized. The three packaged executables are arm64 and link only system dynamic libraries. Production JavaScript contains no demo recorder, licence fixture or hostile-message fixture markers. The bundle was not launched or installed.

The app is `apps/desktop/src-tauri/target/release/bundle/macos/Talos Labs.app`. Its binary hashes, source manifest hash and checks are recorded in `/tmp/talos-four-hour-final-app-verification.json`. Build and signature logs are `/tmp/talos-four-hour-final-app-build.log` and `/tmp/talos-four-hour-final-app-signature.log`. Dependency inspection is `/tmp/talos-four-hour-final-app-dependencies.log`.

The final source manifest covers 602 production source and configuration files, with aggregate SHA-256 `31b062dd1b6906c38b1e5e3c511d227a0c06f24583dfaabbfa96d2c71143f87d`. It remained unchanged during the final build and verification. The 12:32 UTC handoff check confirms the same 602 file hashes and all three packaged binary hashes, recorded in `/tmp/talos-four-hour-handoff-verification.json`. Changes remain uncommitted on HEAD `e285581e0b1db21f1d6ed68bcbfbcc1bfebcb79d`.

Final core and desktop logs are `/tmp/talos-four-hour-final-source-js-tests.log`. Native broad results are `/tmp/talos-four-hour-release-native-tests.log`; final Gmail tests, format and lint results use `/tmp/talos-four-hour-final-source-{gmail-native,fmt,clippy}.log`. Types are `/tmp/talos-four-hour-frozen-types.log`. A later QA-only typecheck also passes, recorded in `/tmp/talos-four-hour-final-qa-types.log`. The non-ignored native run includes read-only checks of a system binary and scratch files. It performs no host scan or account connection. The ignored live tests were not run, apart from the separately reported helper availability probe.

Latest UI results are `/tmp/talos-os-final-layout-{chromium,webkit}/` and `/tmp/talos-os-final-briefing-{chromium,webkit}/`. Visual inspection confirms consistent AI recovery padding, reachable compact navigation and wrapped source chips.

### Final-source session checks

The final artifact completed 63 interaction cycles in each engine. Chromium ran from 10:51:07.958 UTC to 11:21:25.804 UTC, over 1,817.83 seconds. WebKit ran from 10:51:08.040 UTC to 11:21:35.303 UTC, over 1,827.25 seconds. Both passed final history clearing, recalled-evidence retirement and clearing selected mail. Browser errors and external requests remained empty. DOM size reached 323 nodes at cycle three and stayed there. Results are `/tmp/talos-os-final-session-{chromium,webkit}/results.json`.

The Chromium forced-GC heap sample rose from 10,251,032 bytes at cycle one to 12,428,336 at cycle 61. Growth from cycle 51 to 61 was 32,872 bytes. These completed runs did not record post-clear heap. An initial harness attempt rejected legitimate Gmail operations because a broad `/ai/` test also matched “gmail.” Exact task-kind checks replaced it. Earlier failure captures remain in the result directories; the completed reruns pass.

A separate accelerated Chromium diagnostic disabled axe and screenshots during measurement. It completed 150 interaction cycles in 41.5 seconds. Forced-GC samples rose during warm-up, then stayed near 9.60 MB at cycles 130, 140 and 150. The DOM held at 322 nodes from cycle three through 150. Final clearing reduced the DOM to 195 nodes and the sampled heap to 9.34 MB. The demo call buffer was cleared each cycle and ended empty. There were no runtime errors or external requests. The temporary script and results are under `/tmp/talos-memory-diagnostic-1606-150/`. This supports a plateau in that accelerated workload. It does not prove leak-free behavior or cover long-duration timers or live providers.

The first instrumented thirty-minute Gmail run observed its fifteen-minute update, then failed the strict second-update assertion at the end boundary. It is a partial run, not a thirty-minute pass. The harness now waits up to sixty seconds for a final due result and verifies its scan-call count. A sixty-minute run on the same frozen artifact began at about 11:23 UTC. It exited at 12:34:28 UTC with `expected at least 4 automatic 15-minute checks, saw 2`. Its saved checkpoints were elapsed 900,596 milliseconds, showing 11:38 AM, and 4,180,154 milliseconds, showing 12:32 PM. No completed result was written. Terminal output is `/tmp/talos-session-78830-poll.log`; checkpoints are `/tmp/talos-os-final-gmail-periodic-60m-chromium/periodic-checks.json`.

System timing records show a sleep at 12:17:43 UTC and wake at 12:28:20 UTC during that run. This confirms an interruption, but does not explain every missing checkpoint. The evidence is `/tmp/talos-four-hour-power-timing.json`. The run does not establish a continuous sixty-minute pass. An uninterrupted endurance rerun remains necessary before claiming reliable long-session inbox timing.

An earlier Gmail monitor used the supplementary 10:20:30 UTC snapshot at `/tmp/talos-gmail-background-75m-dist`. It recorded four scheduled updates at elapsed 934,381, 1,835,062, 2,735,742 and 3,692,585 milliseconds. Each reported three messages checked. The intended seventy-five-minute run exited without a completed `results.json`; its terminal output was not retained. The exact end duration and exit cause cannot be established from those artifacts. The four checkpoints remain in `/tmp/talos-gmail-background-75m/periodic-checks.json`. This is partial timing evidence, not a completed-run pass.

The earlier assistant snapshot at `/tmp/talos-assistant-session-frozen-0957-dist` completed in both engines. Chromium ran from 09:56:08.150 UTC to 11:59:22.300 UTC, over 7,394.07 seconds, and completed 219 cycles. WebKit ran from 09:56:08.006 UTC to 11:59:22.397 UTC, over 7,394.31 seconds, and completed 218 cycles. Both passed final clearing with no browser errors or external requests. DOM size held at 323 nodes from cycle three. Chromium's sampled forced-GC heap rose from 10,246,424 bytes at cycle one to 13,314,576 at cycle 211. WebKit supplied no heap samples. These are supplementary results from the older 09:55:49 UTC build, not the final product source. Results are `/tmp/talos-assistant-session-frozen-{chromium,webkit}/results.json`.

QA-owned preview servers and browser processes were stopped at 12:35 UTC. Frozen builds, screenshots, result files and terminal logs remain in `/tmp`. No account connection or production app launch was performed.

### Integration limits

No Google client ID is configured in this checkout. Gmail sign-in remains unavailable in the production build until the public ID of a registered Google Desktop OAuth client is supplied at build time. [The setup instructions](../DEVELOPMENT.md#gmail-account-integration) cover registration, the restricted read-only scope and reconnect behavior. Fixture QA does not establish real sign-in, refresh, revocation or account retrieval.

All browser email and AI checks use synthetic adapters. They make no live account or model calls. Native tests use scratch data and injected credential cleanup. The on-device helper was built and its availability check returned `ModelNotReady`; no inference was requested. The packaged app is not launched against the maintainer's saved settings during this QA.

These checks cover tested interaction, contracts and data flow. They do not measure phishing or malware detection efficacy, model accuracy, full-inbox coverage, sender authenticity, attachment safety or execution prevention. A result without indicators is not a safety verdict. All changes remain uncommitted.


## Password assistant follow-up, 30 October 2026

The follow-up ran from 15:35:37 UTC to 16:27:48 UTC, within the one-hour budget. The implementation adds a dedicated password inventory task through the existing ChatGPT, Claude plan, Claude API and Ollama adapters. It sends site names, opaque ids and risk counts only. Imported credentials, generated replacements, usernames and notes do not enter the model. Both external exposure checks and model sharing need visible consent.

The native change queue generates 24-character replacements, applies a reviewed bulk source preference and uses explicit completion states. Start assisted change prepares the replacement, grants exact-origin browser filling and opens the change page. A bundled local Chrome companion supports login filling, password-change filling and a separately approved single submission on supported forms. Submission consumes the approval. Challenges, ambiguous forms, site policies, manager saving and independent acceptance verification remain outside automation.

The merged export substitutes a Talos replacement only after the person confirms that the website accepted it and that exact replacement was saved. A confirmed change using another value blocks export until credentials are refreshed. Source changes and Clear cancel exposure work, erase drafts and revoke browser grants. The loopback server requires pairing, validates the extension identity and exact origins, rejects website origins and never sends credentials to the Talos webview.

### Measured checks

- Live ChatGPT reviewed 500 synthetic accounts across 500 synthetic services and returned 24 valid priorities in 58.65 seconds through the existing native connection. Production validation passed. Results are `/tmp/talos-password-assistant/ai-results.json`. This measures inventory planning, not real website rotations.
- The live Claude attempt returned `needs_sign_in`. Its native route requires reconnecting before live verification. ChatGPT and Claude adapter request/validation tests pass. The demo route uses `claude_plan`, matching the connected-plan provider; an initial harness used the developer API demo provider and was corrected.
- The actual Chrome extension and native loopback bridge passed in isolated Chromium with synthetic credentials. Login and change filling, default no-submit behavior, approved submission, blocked submission retry, exact-origin rejection, MFA challenge rejection and disconnect all pass. The latest run took 1.99 seconds. Results are `/tmp/talos-password-assistant/companion-results.json`. The temporary QA manifest adds only the fixture origin. No personal browser profile is opened.
- The opt-in production breach client test passed with the public Pwned Passwords example in 0.27 seconds. It did not use personal credentials. Normal tests use injected responses, including 500-entry prefix deduplication and cancellation.
- Eight assistant browser flows pass with 500 synthetic accounts across 100 services. They cover ChatGPT and Claude plan demo routes, both themes and widths 900 and 1512. They check consent, bulk choices, exposure screening, the exposed-account filter, model coverage, generation and explicit confirmation. No external requests, runtime errors, overflow or serious/critical axe findings were observed. Results and screenshots are `/tmp/talos-password-assistant-ui/assistant-results.json` and neighboring PNGs. Fixture timings do not establish live provider or real website throughput.
- The existing review walk passes all six theme and size combinations again on the final source. Results are `/tmp/talos-password-assistant-review-final/`; its log is `/tmp/talos-password-assistant-visual-final.log`. Parser, reviewed export and unsupported-field guards remain covered.

### Final source checks

Core tests pass 1,276 tests in 103 files. Desktop tests pass 2,510 tests in 196 files. Native all-target tests pass 908 tests across 27 binaries, with 19 tests ignored. The native library contributes 860 passing and 17 ignored tests. The separately invoked live public-prefix test is outside those totals. Full typechecks, Rust formatting, strict all-target Clippy and `git diff --check` pass. Logs use `/tmp/talos-password-assistant-{final-js,native-final,types,clippy}.log`.

The final local debug app is `apps/desktop/src-tauri/target/debug/bundle/macos/Talos Labs.app`. It is 92.12 MiB, passes deep strict signature verification, and bundles `Contents/Resources/password-companion/`. All seven companion files match the tested source by SHA-256. The web build contains the final assisted-change action and exposure filters. Verification is `/tmp/talos-password-assistant-app-verification.json`. The bundle is intended for local review and uses an ad-hoc signature. It is not installed, launched against personal credentials or notarized. The build log is `/tmp/talos-password-assistant-app-final.log`.

The five-minute target covers inventory review, bulk reconciliation decisions and starting supported account changes. No result establishes that 500 unrelated websites can complete password rotation in five minutes. No personal password export was imported, no real website account was changed, and no git commit or push was made.
