# Move aside what the watch flags

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

Status: design, 2026-10-22,  the maintainer asked for "a malware cleaner" in the paid tier (2026-10-20) and agreed to the research's recommendation: remove what the watch already flags, with undo, and no real-time anti-malware. On 2026-10-22 the maintainer said "keep building". The privileged helper (docs/archive/DESIGN-ADMIN-HELPER.md) is not part of this.

## What the person gets

In the fishy flow for a new start-up item, the "Keep it from starting again" screen gets one primary: "Move it aside". The app stops the item and moves its start-up file into a private Talos folder. Nothing is deleted. Settings lists what was moved, each with "Put it back".

The word "anti-malware" is not used. The paid line reads "moves aside a start-up item the watch flags, with Put it back".

## Rules

1. **Only what the person's account owns, and only start-up files.** V1 runs no administrator command (docs/design/DESIGN-V1-NO-ADMIN.md). The move covers a plist in `~/Library/LaunchAgents`, owned by the person. A plist in `/Library/LaunchAgents` or `/Library/LaunchDaemons` keeps today's route: Reveal in Finder and the advice line.
2. **Only what the watch flagged.** The plist must be a row of the watch's current Details (`WatchStore.details`), with `scope: user_agent` and that exact `plist_path`. It must also pass `check_plist_path` against a fresh listing of `~/Library/LaunchAgents` with the maintainer check. Today `watch.stop_user_agent` binds any listed plist. The move binds tighter.
3. **The program stays where it is.** Without its plist it does not start at login. Moving programs risks breaking installs and raising TCC prompts. The Details disclosure names the program and keeps Reveal. A later step may move a program that sits in a temp or hidden folder (`signals.rs` `in_temp_or_hidden`).
4. **Never delete.** No `rm`, nothing written to `~/.Trash`. The move is `/bin/mv -n` into a new 0700 folder. Evidence stays intact for an expert, which is the rule DESIGN-WATCH section 4 cites.
5. **Undo never needs a licence.** Moving needs the watch, and the watch needs a licence: without one there are no Details, so the bind refuses. Listing and putting back read only the moved-aside folder, so they work after a licence lapses.
6. **Put back restores the file only.** It moves the plist back to `~/Library/LaunchAgents` and does not load it. The item starts again at the next login. If the watch asks about it again, the person answers "This is fine, I know it". The baseline is not edited.
7. **No path from the webview that Rust did not list.** The move takes `FixChoice::Plist { path }`, and the path must be in Details. Put back takes the original path from the `watch_moved_aside` listing, and Rust re-reads the folder to bind it.

## Engine

- `FixBin::Mv`, `/bin/mv`. A catalogue test pins every Mv step to exactly `["-n", <source>, <folder>]`.
- `WATCH_CATALOG` gains two rows, both `Choice::Plist`, user level, never batched:
  - `watch.move_aside_user_agent`, two steps:
    - `launchctl bootout gui/<uid> <plist>`, tolerating exit 3 as the stop row does;
    - `mv -n <plist> <moved-aside folder>`.
    - It rechecks PERSISTENCE and is reversible in the app ("Put it back in Settings").
  - `watch.put_back_user_agent`, one step: `mv -n <moved plist> ~/Library/LaunchAgents`. It rechecks PERSISTENCE.
- The folder is `<app data>/quarantine/<UTC %Y%m%dT%H%M%S%3fZ>-user_agent/`, the layout the removed 024 code used. `removal.rs` already keeps it when it holds a file, and the Remove Talos screen already says so. The new module is `fix/moved_aside.rs`, adapted from `git show 65bf97a^:apps/desktop/src-tauri/src/fix/quarantine.rs`, with only user agents:
  - `dir_for`: named at preview.
  - `create`: made at apply, new, 0700, never through a link.
  - `list`: shows only `-user_agent` folders. Older system copies stay on disk, unlisted.
  - `bind_restore`: the original equals `~/Library/LaunchAgents/<name>`. The copy is a regular file with `nlink == 1`, owned by the person, and its canonical path equals its path. The target does not exist.
- Apply verifies the outcome: the plist is gone from its folder and present in the moved-aside folder (or the reverse for put back). Then it calls `watch::record_fix`, so the disappearance is held for one cycle like any fix.
- The command `watch_moved_aside` returns `{ original, name, movedAt }` rows, newest first. It is main window only and works without the watch or a licence. It goes into `commands.txt`, `generate_handler!` and `default.json`.
- Journal: `WatchActionId` gains the two ids, so preview and apply write the usual `FixPreviewed` and `FixApplied` lines with closed words only.

## Core and webview

- `WATCH_ACTION_IDS` gains `watch.move_aside_user_agent` and `watch.put_back_user_agent`. `MovedAsideItem` is `{ original: string; name: string; movedAt: string }`. `WatchPort` gains `movedAside()`.
- `useFishy` `choiceFor` gives the plist choice to the move as it does to the stop.
- `EradicateScreen`: for a row with `scope === "user_agent"` and a `plistPath`, it is an `ActionStep` running `watch.move_aside_user_agent`, with primary "Move it aside" and link "I'll do it later". Any other row keeps the Login Items pane route.
- Settings: a "Moved aside" section, drawn only when the list is not empty and shown whatever the licence. Each row reads "A start-up item, moved aside on <date>", with the file name under Details. "Put it back" takes two taps. The first shows "It starts again the next time you log in." and a "Put it back" confirm. The second runs preview and apply.
- Demo: `DemoWatch` answers the two actions and `movedAside()`. `moved=1` seeds one row, and a demo move adds one.
- Copy: no "quarantine", "malware" or "anti-malware" in the person's strings. The guided-string rules and the banned words apply.

## Contract tests that change

- `tests/playbook_contract.rs`: `WATCH_CATALOG.len()` goes from 1 to 3.
- `fix/catalog.rs`: the one-watch-row test becomes three rows, and the Mv shape test is new.
- core `test/watch/playbook.test.ts`: `WATCH_ACTION_IDS` gains the two ids.
- `tests/capabilities_contract.rs`: the new command is added.
- `tauri-fix.choice.test.ts` "no quarantine on the port" stays true: the fix port does not grow, the watch port does.
- `FixCard.test.ts`: "no Move it aside button" stays true for check-up rules.
- The playbook rows are unchanged. The judge cannot name the move, because no `act.*` row points at it.

## Order of work

1. Rust, core and adapters: the engine, the module, the command, the journal ids, the port, the Tauri and demo adapters, and the tests.
2. Webview: the eradicate screen, the Settings section, the copy, the harness shots in `walkWatch` and Settings, and qa/README.
3. Docs: SECURITY-MODEL Boundary 4 and "Data at rest", DESIGN-WATCH's "Not offered" line, readme's paid line, TASKS, QA-REPORT.

## Left out, with reasons

- Unsigned apps: macOS's App Management protection may block another app from moving a bundle. Check that on a signed build first.
- Programs: rule 3.
- System folders: rule 1. This waits for the helper.
- XProtect detections as a watch signal: `xprotect logs` reads without root on macOS 27.0.1 and shows the periodic scans. This Mac has no detection, so the line format of a detection is unknown.
- Picking the flagged row: Details rows carry no reason, so with two new user agents the screen uses the first user-agent row. Details names the file, so the person sees what moves. Per-row reason words are a later step.

## Unverified

- `mv -n` between `~/Library/LaunchAgents` and the app data folder on the maintainer's Mac. Both are on the Data volume.
- Whether macOS's Background Task Management notifies when a put-back adds the plist again.
