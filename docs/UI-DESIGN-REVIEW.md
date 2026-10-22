# UI design review, 2026-10-22

This review covers the desktop UI and its regression checks. The owner confirmed that the other active session should keep the move-aside engine and adapters. Those source changes were preserved.

## Current design

The precedence rules in [V1-VERIFICATION](V1-VERIFICATION.md) still apply. [DESIGN-MOVE-ASIDE](DESIGN-MOVE-ASIDE.md) adds user-level move and restore actions to V1. It supersedes the older removal of those actions only for flagged files in the person's LaunchAgents folder. The administrator helper and other platforms remain post-V1 work.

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
