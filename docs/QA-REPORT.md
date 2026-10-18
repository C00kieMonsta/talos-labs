# QA report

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
- `docs/DESIGN.md`: backup and browser collector sources, the 023 fail-title example, the unknown-finding note in the free tier, filters on the route, the Dismiss and Rescan-while-rechecking transitions, the recheck deadline, the ENOENT note for browser data dirs, and the status-aware browser prompt labels.
- `docs/RULES.md`: TL-MAC-027 row describes the `SnapshotDates` fallback.
- `docs/SECURITY-MODEL.md`: Defaults row names the Time Machine `Destinations` read; the file inventory lists the browser bundle metadata stat.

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
cd /Users/antoineboxho/Developer/Personal/02_projects/talos-labs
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
- `docs/DESIGN.md`: accounts and persistence sources, Firefox behind Full Disk Access, section 7 transitions (cancelled Rescan, `collectSection` signal, surviving explanations, `explain` on rechecking), `report_store.rs` line, the command surface with `cancel_section`, the two-flag paragraph, the out-of-scope line.
- `docs/SECURITY-MODEL.md`: Dscl row, the plist rule, Firefox, `cancel_section` in the command list.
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

The app was restyled to the Mineral design kit (`Talos-Labs-Mineral-Design-Kit-v1`, token mapping in `docs/DESIGN-MINERAL.md`). Three fixers (guided, expert, rust) applied the parity, clean-copy, a11y-structure and mandated items. This pass re-ran every check on the merged tree, read the screens against the kit prototype and closed what was left.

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
| Real app | port 1420 was held by the owner's instance, so `src-tauri/target/debug/talos-desktop` ran directly for 20 s: empty log, no panic, killed afterwards |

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
- The owner's vite process on port 1420 (pid 94832) was left alone. The demo server this pass started on 1490 was stopped.

## Warmth and urgency

Final check of the warmth pass (docs/DESIGN-WARMTH.md) after both implementers finished: the guided end screen back to labelled groups of 44 px rows with a "Do this next" card and an urgency line, and the moodboard's gradients and grain on the canvas, hero bands, primary buttons, progress fill and score ring.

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
| Real app | port 1420 held by the owner's vite (94832) and app (61487); `src-tauri/target/debug/talos-desktop` ran directly for 20 s, empty log, no panic, killed |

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

Date: 17 October 2026. Round for the menu bar watch (`docs/DESIGN-WATCH.md`): the tray item and the 320 px window, the Rust watch loop, the "something seems fishy" guided flow, the Watch section in Settings, the kill-switch rewrite of the two AI providers, and the ACL manifest over the app commands. Demo mode only for the screens; the Rust side by its own tests. Nothing in this round runs a catalogue action, writes a LaunchAgent, starts a sign-in or touches `~/.claude`, `~/.codex` or the Keychain on this Mac; live checks are read-only probes; at most one dev-build banner, under Terminal's name. The result cells below are from the run on the final tree; the rows not run in this pass say so.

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

Date: 17 October 2026. Final check of build A of iteration 4 (`docs/DESIGN-ITERATION-4.md`): DESIGN-PLAYFUL (TASKS #21, the motion vocabulary, `app/motion.ts`, `CountUp`, `qa/motion.ts`) and DESIGN-AGENT part A (TASKS #23, `packages/core/src/activity/`, `apps/desktop/src/activity/`, the rows on the guided step frame). Another session was editing the licence gate in the same checkout, so the files listed under "Deferred" were not touched by this build. Demo mode only for the screens; no fix, no admin command, no git command, nothing in `src-tauri` changed. Result cells are from the run on the final tree.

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
- Docs not in this build's list: `docs/DESIGN-MINERAL.md` section 5 (the eight motion table rows and the spiral exception to "no ambient looping motion"); `docs/DESIGN-WARMTH.md` 9b (one sentence pointing at DESIGN-PLAYFUL, the breath runs downward); `docs/DESIGN-CHAT-UI.md` line 314 (`working: "working"` in `CHAT.word`); `docs/DESIGN-PLAYFUL.md` 3.11 ("passed to `useEased` as its restart token", not a `key`) and 3.1 (the three welcome delays are literal 200/300/400 ms, so the `.guided-welcome-first` selectors sit in the `guided.css` `animation: none` block); `docs/TASKS.md` rows #21 and #23 part A.

### Open

- The failing `useGuided.steps.test.ts` case above, for the session that added it.
- The three expert axe timeouts above did not reproduce on the rerun; they are logged as a one-off, not investigated further.
- `ACTIVITY_STRINGS.sections` is `GUIDED_SECTION_LABELS`, which carries three progress sentences ("Checking your login keys" and two more); nothing feeds `section` rows in part A, and part B should add nouns for `ssh`, `passwordPolicy` and `dotfiles` under the banned-word test.
- `apps/desktop/src/scan/machine.ts` keeps a local `RecheckResult` union structurally identical to core's; a later cleanup can import it.
- Only on a real Mac: the password dialog's timing against the "your password" row on a fast batch, VoiceOver's reading of the always-mounted `p.guided-activity-status` during a batch, the tick's `stroke-dashoffset` under the 0.001 ms rule, WKWebView flipping `prefers-reduced-motion` live.
- The demo server on 1496 (vite pid 86401) was stopped. The scratch scripts stay in `apps/desktop/qa/scratch/it4a/` (git-ignored). No git commands were run.

## Chat home

Date: 17 October 2026. Final check of the chat build (TASKS #12 and #20, `docs/DESIGN-CHAT.md` and `docs/DESIGN-CHAT-UI.md`, index `docs/DESIGN-ITERATION-4.md`), session talos-labs-95, on HEAD 950a8cf plus the uncommitted work of build A and the chat. Another session edits the menu bar window in the same checkout, so nothing under `src/watch/`, `src-tauri/src/watch/`, `tray.rs`, `commands.rs`, the two watch adapters or `docs/DESIGN-WATCH-WINDOW.md` was touched. Demo mode only for the screens; no fix, no admin command, no git command.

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

Folder `apps/desktop/qa/screenshots/chat/` (git-ignored). Read against CHAT-UI's mock-ups and the owner's tests: `chat-opening` (light 1100, dark 900), `chat-opening-since` (dark 1100), `chat-opening-free` (light 900), `chat-batch-card` (dark 1100), `chat-activity-batch` (light 900), `chat-activity-done` (light 1100), `chat-activity-failed` (light 1100), `chat-model-cards` (dark 1100), `chat-model-waiting` (dark 900, light 900), `chat-still-waiting` (light 1100, dark 900), `chat-stopped` (light 900), `chat-limit-notice` (light 900), `chat-watch-act-now` (dark 1100), `chat-lock-card` (light 1100, dark 900), `chat-end` (dark 1100), and the guided end screen `guided-end-partial` (light 1100, dark 900) and `guided-end-all-done` (dark 1100). What matches: the opening parks at the top with the headline, the rust urgent line and the one live card, so the first thing to click is the card's primary; the batch card's three rows, its one primary and "Explain this"; the two activity rows with the kit key and the lower-case state words "done" and "your password"; the result list with ticks and the "Did not change" row with the cross; the model block with the rule, the caret, the badge from the first moment and "Still waiting for ChatGPT." under it; the limit notice under the person's turn with the same sentence in the composer's slot and the three chips still live; the act-now exchange with the red octagon, "See what to do" and "This is fine, I know it"; the lock card with four rows, "Buy the full version, €24 a year", the paste field and "Not now"; the strip's three text links, "Chat" on the walk-through's strip; dark values on every token.

One defect, fixed: at 900x600 the shots of a streaming turn (`chat-model-waiting`, `chat-still-waiting`) left the badge and the still-waiting line below the fold. Two causes, measured with a Playwright probe: `useStickToBottom` followed no content growth while `state.stream.kind !== "idle"`, so the line that lands while the model is still silent was not followed; and a resize of the log while a turn streams was not followed either, which is what the harness does between its 1100 and 900 shots. `apps/desktop/src/chat/scroll.ts`: the ResizeObserver follows a change of the log's own `clientHeight` whatever the stream (one comment: a resize of the log itself is never a partial). `apps/desktop/src/chat/ChatScreen.tsx`: the hook's `streaming` is `state.stream.kind === "streaming"`, so only partials are left unscrolled. `apps/desktop/src/chat/scroll.test.ts`: one case with a stubbed `ResizeObserver` (growth with no resize waits while streaming; a resize follows). After the fix the probe reads distance 0 from the bottom at 900x600 after the send, after the still-waiting line and after a 1100 to 900 resize; both shots show the caret, the badge and the line above the composer. `docs/DESIGN-CHAT-UI.md` section 5 carries the note.

Observations, not changed: the lock card at 900x600 and the batch card at 1100 are taller than the log, so their headline sits above the top edge while the primary stays above the fold (the design's bottom-stuck default, kept by the earlier fixer); `chat-end` on a one-step plan reads "I found 1 thing to fix." then `PLAN.urgent` "One of these is urgent.", the same pair the v0.3 plan screen draws (`guided/screens/PlanScreen.tsx:26`), so a singular line is a shared copy change outside this build; the chat's end title after one snooze and no fix is `END.partial` "Your Mac is safer than it was.", the same choice `EndScreen.tsx:171` makes; programmatic headline focus draws the focus ring in headless Chrome (`chat-watch-act-now`), as on the guided steps.

### Docs touched in this pass

`docs/DESIGN-CHAT.md` "As built" gains one bullet with CHAT-UI's "Docs touched" items (the `region` role, `activity` and `notice`, "New messages", `ICONS.send`, the three strip links, the opening's live card rule, the `src/chat/` files, the guard line, the free composer assertion). `docs/DESIGN-AI-PRESENCE.md` section 5 "Blocks": the chat's badge is drawn from the moment the block is appended. `docs/DESIGN-CHAT-UI.md` section 5: the scroll note above. `docs/TASKS.md` rows 12 and 20: "built, uncommitted (talos-labs-95); not yet verified by the owner". Already in place from the build and checked here: `docs/SECURITY-MODEL.md` Boundary 3 "The chat task" with `names`, the four "Injection defences" sentences and `watch_open_main`'s question rule; `docs/DESIGN-AI-PRESENCE.md` sections 1 and 8; `docs/DESIGN-V03.md` sections 1 and 7; `docs/DESIGN-AI.md` section 3; `readme.md`'s chat paragraph; `docs/DESIGN-AGENT.md` 2a and 4; `docs/DESIGN-PLAYFUL.md` 3.8; `apps/desktop/qa/README.md`.

### Deferred to the other session's files

- `packages/core/src/ports/watch-port.ts`: `WatchOpenScreen` gains `"chat" | "connect"`, `openMain(screen, question?)`, the `onOpen` and `onShown` payload gains `question?: string`. `App.tsx`'s `onWatchOpen` is typed structurally as `{ screen: string; question?: string }` and compiles before and after.
- `apps/desktop/src/adapters/tauri-watch.ts`: pass `question` through when it is a string of at most 500 characters. `apps/desktop/src/adapters/demo-watch.ts`: `watch_open=chat&question=` replay (the chat replays it through `withWatchOpenReplay` in `src/app/demo-boot.ts` until then).
- `apps/desktop/src-tauri/src/tray.rs` and `commands.rs`: `OpenScreen::Chat` and `OpenScreen::Connect`, `watch_open_main(screen, question?)` and the `watch:open { screen, question? }` emit; the `chat` case must route to `{ name: "chat" }` (the ask route no longer exists). `apps/desktop/src-tauri/tests/ai_no_logging.rs`: add `src/commands.rs` to `FILES`.
- `apps/desktop/src/watch/WatchWindow.tsx`: the ask field and the "Ask why this matters" link that call `openMain("chat", text)`; the main window matches the draft against core's `askWhyQuestion(headline)`.
- `apps/desktop/src/guided/copy.ts` WATCH block: `WATCH.askWhy` and `WATCH.askPlaceholder`; `copy.test.ts` asserts `WATCH.askWhy` equals the chat's text whenever the key exists.
- `docs/DESIGN-WATCH-WINDOW.md`: the ask-field section should say the main window takes the draft through `ChatDraftContext` (`apps/desktop/src/chat/draft.ts`), the event is `draft_received { text, autoSend }` in `apps/desktop/src/chat/state.ts`, and the quoted `CHAT.askWhy` form at line 266 versus the unquoted core text is theirs to resolve.
- `App.tsx` does not pass `next` into `useWatch`, so "Up next" shows only in the demo (the watch session's note). `watch:open { screen: "noticed" }` still goes straight to `fishy.open` (pinned by App tests); the chat appends the act-now exchange whenever `WatchState` becomes `act_now` while mounted, and routing the notification tap through the chat first is an owner call.
- Closed by a9067b8 (the watch session): `WatchOpenScreen` carries `"chat" | "connect"` and `openMain(screen, question?)` in `packages/core/src/ports/watch-port.ts`; `tauri-watch.ts` passes the question with `chat` only, cleaned and cut at 500; `demo-watch.ts` hands it to `onOpen` unrecorded and `demo-boot.ts` replays `watch_open=chat&question=`; `tray.rs` has `OpenScreen::Chat`; `WatchWindow.tsx`'s ask field and "Ask why this matters" send `WATCH_WINDOW.askWhy(headline)`, which is core's `askWhyQuestion`; `src/watch/copy.ts` holds `askPlaceholder`.
- Closed in this pass, 17 October 2026: `App.tsx` passes `next` into `useWatch` (`nextAction(plan, report)` as `{ reportId, ruleId, kind }`, an `unlock` read as `details` since the window only opens home, null without a plan or report; `useGuided` now runs before `useWatch`), pinned by an `App.test.ts` case that lands the launch check-up at pace 0; the earlier four-argument `setProfile` assertions carry the fifth `null`.
- Closed in this pass: the chip (`chat/controller.ts`) and the auto-send match (`chat/useChat.ts`) both read `askWhyQuestion` from core, pinned in `useChat.test.tsx` (the exact text sends once, one character off stays a draft); the unused `CHAT.why` and `CHAT.askWhy` templates left `guided/copy.ts` and `copy.test.ts` no longer looks for a `WATCH.askWhy` string.
- Closed in this pass: `ai/schemas.rs` and `explainer/schemas.ts` cap `ratingReason` at 120 (`explainer-schemas.json` re-emitted, the only fixture that changed; `WATCH_LIMITS.maxReasonChars` was already 120); `qa/motion.ts` `motion-watch-status` measures the crossfade on `watch_flip=act_now&watch_flip_after=1500` (the act span fades in on its first frame, the live region keeps its node); the chat walk's `chat-activity-watch-check` (`check_delay=60000`) and `chat-watch-act-now-mid-chat` (`watch_flip`) ran on port 1501, 164 shots, exit 0, no warning; `motion.ts` "every moment measured".
- Checks on this tree: `pnpm -r typecheck` clean; `pnpm -r test` core 74 files 735 passed, desktop 103 files 1179 passed; `cargo test` 432 passed, 10 ignored; `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` clean. Still open on the watch side: `docs/DESIGN-WATCH-WINDOW.md` does not name `ChatDraftContext` or `draft_received`; `tests/ai_no_logging.rs` lists no `src/commands.rs`; `watch:open { screen: "noticed" }` still goes straight to `fishy.open`.

### Only on a real Mac

ChatGPT and Claude streaming (time to first word, the 8 s still-waiting line, a 429 arriving mid-stream, Claude Code's spawn with a watch call in flight); the password dialog's timing against the "your password" row on a fast batch; VoiceOver's reading of the one status element during a batch and a model turn (rows and headlines announced once, the transcript not re-read); the 900x600 fold with the Explain disclosure open on the live card; a `watch:open` draft arriving before the launch check-up lands; the spiral breath's CPU cost on an Intel Mac over a long Claude turn; the single-instance hand-off above, run again with no other instance alive.

The demo server on 1499 (vite pid 73389) was stopped. No git commands were run.

## Seamless chat

Date: 18 October 2026. Final check of the seamless chat pass (TASKS #25 with #20 and #23, `docs/DESIGN-CHAT.md` "As built", `docs/DESIGN-CHAT-UI.md` sections 2, 4 and 5), session talos-labs-95, on HEAD a963e86 plus the uncommitted work of this pass and of the other session (threats v2, DESIGN-DAILY and the long-lived Claude Code process). Nothing under `src-tauri/`, the Claude adapter, the watch files, the rules or the fixtures was touched. Demo mode only; no fix, no admin command, no git command, no `claude` binary.

### The owner's six points

1. Two identical "Details: Your disk is not locked" rows under one reply. Rows are deduplicated by rule id (`apps/desktop/src/chat/reduce.ts` `rowCovered`, `dropRowsFor`): never twice in one reply, never for a rule an idle, working or failed card already names, never again in the same exchange. `chat-model-cards` and `chat-apple-derived-row` assert it; the shots show one card and no row for its rule.
2. "hi" produced an empty block with "Written by Claude. Not verified." and a disk card. The register is amended: the model may speak as itself, and `packages/core/src/explainer/prose.ts` rejects only action claims and app-identity claims, so a greeting passes (`chat-greeting`: two paragraphs, the badge, no card, no row). A blank or dropped reply never renders as a block: the one line `CHAT.couldNotUse` with "Send again" on the person's turn, no badge, no card, pending intents not run (`chat-dropped-reply`, both schemes). The badge renders only with text (`ChatModel.tsx`). A conversational turn with no intents and no related ids attaches nothing. The exact empty block the owner saw on the live Claude build was not reproduced on the UI side; the Claude adapter and `claude_stream.rs` are the other session's.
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

`docs/DESIGN-CHAT.md` "As built": the final-check sentences on the register, the `pace=0` cadence and the paywall rule. `docs/SECURITY-MODEL.md` "Injection defences": the prose check drops only action and identity claims; paths, ports and commands are still dropped by the machine-text rules. `docs/TASKS.md` rows 20 and 23 state cells. `apps/desktop/qa/README.md` `chat-model-cards` cell. `apps/desktop/qa/harness.ts` `chat-model-cards`: `{ paced: true }` and the twelve-length bar.

### What the Claude adapter side still owes

`apps/desktop/src/adapters/claude-plan-explainer.ts` and `src-tauri/src/ai/claude_stream.rs` (the other session): word-by-word partials as in point 3; the first partial `{ reply: "" }` as soon as the output call starts so the still-waiting line is not shown for a model already writing; and `ai/schemas.rs` brought level with the core fixture (the failing contract above). `docs/DESIGN-CHAT.md` section 3 (lines 27, 34, 338, 413) still describes the old second-person rule and `containsAppVoice` outside "As built".

### Only on a real Mac

The live Claude build: whether "hi" still yields an empty block once the adapter forwards partials; time to first word on the long-lived process; the 8 s still-waiting line against a slow first token; the on-device 3B model's window with the longer `ON_DEVICE_CHAT_SENTENCE`; VoiceOver's reading of a streamed paragraph; the spiral breath's CPU on an Intel Mac over a long turn.

The demo server on 1505 (vite pid 84072) was stopped. No git commands were run.

## First paint

Date: 18 October 2026. Final check of the first-paint pass (TASKS #20 and #25, `docs/DESIGN-CHAT-UI.md` "As built" paragraph "First-paint pass", `docs/DESIGN-CHAT.md` "As built" bullet), on HEAD cebf836 plus the uncommitted work of this pass and of the other session (daily reading). The owner's report: "the chat interface is very weird and not working, you can see it keeps being blank and you don't see message sent for the first 10 seconds."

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

Every detour unmounts `ChatScreen`, so a turn in flight is stopped at the detour rather than continued (the brief asked for Details to continue it; it needs the controller hoisted out of `useChat`, deferred as the plan said). Activity rows under a card are not in the store and do not survive a detour. `useChat.test.tsx` holds two first-paint describes with one overlapping case (the unmount-to-stopped-turn); both pass. The strip reads the old links for one frame on every phase change (pre-existing). The live Claude build is unverified by the owner.

Review fixes (2026-10-18): the detour stop now reads "Stopped when you left." rather than "Stopped." (the round-trip shots assert the new line); continuing a turn across Details stays deferred. The compositing cause of the owner's blank transcript is a hypothesis: Playwright WebKit drew the first frame correctly before and after the `will-change` layers, so the shots cannot tell fixed from unaffected. One run of the real Tauri app is needed: type a question and watch the first second for the bubble, the caret and the Writing line. If the blank persists, the next leads are the Claude adapter's `claude_chat_turn` path (a turn hangs while the Rust command is missing) and HMR mid-edit; text antialiasing is not a lead, since `base.css` sets `-webkit-font-smoothing: antialiased` globally.

### WebKit evidence

`qa/screenshots/first-paint-webkit/chat-model-waiting-webkit-light-1100.png` (Playwright WebKit, light, 1100x760, one plain screenshot after the one-evaluate read): the opening at the top, the disk card, "5 more in the full version.", the person's bubble "Why does the disk matter?", the model block's rule with "Writing" under the caret, the Stop square beside the field. `chat-opening-webkit-light-1100.png`: the same opening with the four chips and the Send arrow, no block. The same two states in Chrome (`first-paint/chat-model-waiting-light-1100.png`, `-dark-900.png`) read identically apart from the scheme. What WebKit cannot show: the engine drew the first frame correctly before the `will-change` layers too, so the shots prove the DOM and the paint in Playwright's WebKit, not the fix in WKWebView.

### What only the Tauri window can confirm

The owner's blank transcript was not reproduced in Chrome or in Playwright's WebKit. Please run the app, open the chat on Claude, type a question and press Enter, and report the first second in order: does the bubble appear at once, does the block with the caret and the "Writing" line appear under it, and does the first word replace the caret (or the "Still waiting for Claude." line arrive at 8 s)? If the transcript is blank for those ten seconds, the next leads are the Claude adapter's `claude_chat_turn` path and HMR mid-edit, both outside this pass.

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

Not done: the "Your week" chip in the fourth opening slot (DESIGN-DAILY section 3, DESIGN-AGENT 2j), and the "designed, not built" headings in `docs/DESIGN-DAILY.md` section 3 and `docs/DESIGN-CHAT-UI.md` section 2 still read so. Only on a real Mac: `claude_chat_warm` at mount on the live build, and whether a turn after Check again answers on the fresh process.

The demo server on 1511 (vite pid 27705) was stopped. No git commands were run.

## Agent part B, chat side

Date: 18 October 2026. The final check of the chat side of docs/DESIGN-AGENT.md part B on HEAD 98982bf plus the uncommitted tree, after the review fixes (DESIGN-AGENT section 12). Demo mode only, a static build on port 1514; no git command, no `pnpm tauri dev`, no `claude` binary, nothing run as admin. The seven items of the brief, as built:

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

docs/DESIGN-AGENT.md section 12 (a final-check paragraph appended), docs/TASKS.md row 23 (the state cell only), this section. docs/SECURITY-MODEL.md is unchanged: the chat-side paragraph already describes the three calls, and nothing new is persisted or sent (the transcript store is one in-memory entry; `closeWatchUntil` is in Rust's `watch-settings.json`, already in the table).

### Left open

- `watch-window-closer-hour` (320 px, `watch=calm&closeWatch=60`) is the watch walk's and is not in the harness yet.
- A look-rated round appends no watch card (`cardHeadline` would read "Act now:"); the state line stands alone until the owner chooses a look headline.
- The demo's apple provider emits the judge's reason, so `chat-investigate-apple` asserts the badge, not "no grey line".
- The activity rows of a round live in `useChat`'s `extras`, not in the transcript store; a detour drops them and the state line survives.

### Only on a real Mac

A full investigation round on a licensed signed build (the socket-table probes are unreadable on `pnpm desktop`); the `rfd` save panel under `Accessory` activation when the main window was opened from the tray; the one-hour closer watch across a sleep; the time from tap to first row on a cold sweep.

The preview server on 1514 (vite pid 19109) was stopped. No git commands were run.

## Checkup task and the daily paragraph

Date: 18 October 2026. The final check of docs/DESIGN-AI-PRESENCE.md moments 1 to 4 and docs/DESIGN-DAILY.md section 4 on HEAD 69993b3 plus the uncommitted tree, after the review fixes (DESIGN-AI-PRESENCE section 11). Demo mode only, a static build on port 1516; no git command, no `pnpm tauri dev`, no `claude` binary, nothing run as admin. No source file changed in this check.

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

docs/DESIGN-AI-PRESENCE.md section 11 (a final-check paragraph), docs/DESIGN-DAILY.md "Section 4 as built" (a final-check paragraph), docs/SECURITY-MODEL.md Boundary 3 "The checkup task" and the "Last readings" row of Data at rest (one sentence each), docs/TASKS.md rows 10 and 24 (the state cells only), this section.

### Left open

- The Rust commands `brief_load`, `brief_save` and `brief_clear`: until they land the Tauri build re-asks the plan brief once per launch and skips the daily call (`FileBriefStore.persists` false).
- `engine.rs` does not exempt `Task::Checkup` from the 25 s first-partial timeout, so a slow on-device reading is reported as `internal`; the `mod.rs` task-name assertion and the Swift field-name parity test are not written.
- Moments 5 to 8 of DESIGN-AI-PRESENCE and the watch window line; `markFixed` is not wired to `recordDailyFix`.
- `App.test.ts` has no case for the Reset, Disconnect and switch-off clears wired in `App.tsx`.

### Only on a real Mac

The real plan reading on ChatGPT and on Claude Code (the demo's text is canned); the daily paragraph's drop rate under the numbers rule, which a live model may fail often enough to leave the card bare; the on-device checkup once Apple Intelligence reports the model ready (this Mac answers `model_not_ready`); the busy rule on Claude Code, where a person's request must stop a running brief on the one long-lived session.

The preview server on 1516 (vite pid 80292) was stopped. No git commands were run.

## State of the tree, 422795e

Date: 18 October 2026. The whole-product regression walk on the owner's editor commit 422795e (the agent-B chat side, the checkup task and the daily paragraph, the brief store's three commands), run by the watch-side session from a static demo build (`VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist`, `vite preview --port 1431`). The only file that changed after the bundle was built was `src/styles/CONTRAST.md`, regenerated with no diff, so every row below is of 422795e.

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

Nothing the walks show is unowned. `qa/screenshots/state` was emptied at 10:33 by something outside both sessions (git-ignored, no commit touches it); the walk was re-shot into `qa/screenshots/state-422795e` for reference. The visual pass over the shots is folded into the next iteration's QA, which the owner opened on 18 October with a new brief (code blocks for commands, agent-run fixes as recipes, the Full Disk Access listing, shorter copy, a responsive wide layout, the model badge replaced by a disclaimer at connect time, a sidebar with back buttons): `docs/DESIGN-ITERATION-5.md` when written.

The preview on 1431 is stopped at the end of this check. No git command other than the commit of this section was run.

## Wide windows, iteration 5 layout lane

Date: 18 October 2026. The owner's screenshot showed the end screen at full width with the column sitting left. Reproduced on a static demo build (`VITE_TALOS_DEMO=1 vite build --outDir /tmp/talos-demo-dist-95`, `vite preview --port 1521`) with a read-only Playwright probe (`qa/scratch/wide-95-layout/probe.ts`, git-ignored, 36 PNGs under `before/` and `after/`) that measures `main.guided`, `.content` scroll against client width, `.chat-foot`, `.chat-composer`, `.screen`, `.expert-grid`, `.findings-layout`, `.detail > .card` and `.settings` at 1512x900, 1800x1000 and 2200x1200 on twelve screens.

### Before, HEAD d61ffad

| Screen | 1512 | 1800 | 2200 | Cause |
|---|---|---|---|---|
| Welcome, plan, step, end partial, end all done, chat opening, week, What I watch | `main.guided` 476+560, offset from centre 0, `.content` 1512/1512 | 620+560, 0, 1800/1800 | 820+560, 0, 2200/2200 | None in HEAD. `guided.css` centres the column (`width: min(var(--guided-width), 100%); margin: 0 auto`); the spiral band is a 400 px clip at the right edge (1112, 1400, 1800) and the horizon band spans the viewport; `.chat-foot` and `.chat-composer` share the column's box. The owner's shot is the pre-seamless state the earlier section recorded as fixed; only `chat-wide` pinned it. |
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
| Settings `.settings` | 220+1292 | 220+1580 | 220+1980 |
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

The preview on 1521 (vite pid 44419) was stopped at the end. No git command was run by this lane; the owner's commit 060e23d swept the three CSS files and the first harness and README edits in with the voice lane's work, and the checks table above was run against that commit.
