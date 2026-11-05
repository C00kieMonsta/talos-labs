# V1 runs no administrator command

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

Status: built, 2026-10-21, not yet verified by the maintainer on a real Mac. Decided by the maintainer in  ("yes" to the plan below). Supersedes the admin path of docs/archive/DESIGN-ADMIN-DIALOG.md for V1. In-app admin fixes return after V1 through docs/archive/DESIGN-ADMIN-HELPER.md.

## Why

The admin fixes do not work. `AuthorizationExecuteWithPrivileges` starts the tool with root's effective uid and the person's real uid. socketfilterfw, sharing and launchctl check the real uid and refuse ("Must be root to change settings."). The journal shows TL-MAC-002 failing with a nonzero exit on 2026-10-20. The `AS_ROOT` wrapper (`/usr/sbin/chroot -u root -g wheel / /usr/bin/env -i ...`) is killed with signal 9 on macOS 27.0.1 before the tool starts (journal, 2026-10-21 11:51:54Z and 11:52:05Z). the maintainer chose the recommended, future-proof and cleanest route: no admin command from the app in V1, the broken code removed, a privileged helper after V1.

## Rules

1. Nothing in the app runs as root or raises the administrator dialog. No `AuthorizationExecuteWithPrivileges`, no `AS_ROOT`, no osascript admin fallback.
2. The 13 password fixes with a Settings pane become pane routes (`fix.apply.kind: "deep_link"`): 002, 003, 007, 008, 009, 015, 016, 019, 020, 021, 022, 033, 034. `pane` is the rule's `settingsPane`; `watch` is the sections its in-app row rechecked; `watchEvery` 3; `reveal` null. `guided.verb` is "Show me where", `guided.where` one sentence of where to click (new copy, within the guided-strings rules), `guided.done` unchanged.
3. The 3 password fixes without a pane become by-hand rules (`kind: "manual"`): 011, 017, 024. `watch` is the sections they rechecked, `watchEvery` 3, `reveal` "plist" for 024 and null for 011 and 017. `guided.verb` "Details", `guided.where` null. Their `fix.steps` are the by-hand route; check each still reads true without an in-app fix.
4. The 5 fixes that need no password stay in the app: 013, 025, 029, 030, 032. The batchable set becomes the batchable ones among them (013, 030, 032).
5. The watch's admin actions become pane routes. `act.disconnect_network` and `act.reconnect_and_watch` open Network. `act.block_incoming` opens Firewall as a separate incoming filter. Since the 2026-10-23 containment correction, the wired disconnect and recover screens also open Network and recovery leaves the firewall settings intact. `act.stop_background_program` keeps `watch.stop_user_agent` for an agent in the person's own folder; for a system daemon it reveals the plist and gives the advice line, with no admin row. DESIGN-MOVE-ASIDE later adds the user-level move and restore rows.
6. Removed, not left dormant: the Authorization Services backend (`fix/admin_authorization.rs`, `fix/admin.rs`'s backend switch, `AS_ROOT`, `CREDENTIAL_TTL`, `end_session` and its call in lib.rs), `fix/admin_osascript.rs` and the `admin-osascript` feature, the admin phase of `fix/batch.rs`, `prompt_for`, 017's policy writer and undo (`fix/account_policy.rs`, `REVERT_CATALOG`, `components/PolicyUndo.tsx`, `FixChoice::Revert`), 024's move-aside and put-back (the quarantine move rows, `RESTORE_CATALOG`, the `quarantine_*` commands, `screens/MovedAside.tsx`), 022's share binding, the `FixBin` entries only admin rows used, and any crate only they used. The read-only collectors stay. `removal.rs` keeps an existing quarantine folder, so `quarantine::ROOT` may stay as the folder name.
7. No string says the app asks for the administrator password or that a fix opens macOS's password dialog. "A licence lets me fix things for you" stays: 5 in-app fixes, Check again, the watch and ChatGPT or Claude.

## Order of work (each step compiles)

1. Lane A, in one landing: the rules of 2 and 3 (core), the in-app set of 4, the watch actions of 5 (core playbook and port, Rust playbook and `WATCH_CATALOG`, the fishy flow), the removals of 6 in Rust and in lane A's desktop files (FixCard, FixSheet, fix-copy, FindingDetail, PolicyUndo, MovedAside, Settings' developer block if it lists moved items, the demo and Tauri fix adapters), the fixtures (`pnpm fixtures:emit`, `fix-catalog.json`, `playbook.json`) and lane A's tests and harness walks. Types keep `needsPassword` (false on every remaining row) and the unused `FixApplyChoice` values, so lane B still compiles.
2. Lane B: the panel and chat drop the password line, the admin batch phase and any copy that promises the password dialog; re-pin their tests and walks (the batch shrinks to 013, 030 and 032).
3. Lane A: `needsPassword`, `PASSWORD_SENTENCE`, the `wrong_password` and admin-cancel copy, and the unused `FixApplyChoice` values leave the types.
4. Both: docs (SECURITY-MODEL Boundary 4 rewritten to "no privileged path", RULES, LICENSING, readme, DESIGN-ADMIN-DIALOG marked superseded, DESIGN-ADMIN-HELPER marked the post-V1 route, TASKS), then one regression.

## What stays unverified

- Each pane route lands on the right pane on macOS 27 (the deep links are the existing `SettingsPane` targets).
- The watch's recheck after the person changes the setting in the pane (the existing pane watcher).

## As built (2026-10-21)

Checked against the working tree on 2026-10-21, after steps 1 to 3.

### Commits

- 2ff5e43 docs: DESIGN-V1-NO-ADMIN, V1 runs no administrator command (this document).
- 65bf97a feat: V1 runs no administrator command, step 1 of DESIGN-V1-NO-ADMIN (lane A: the rules, the catalogue, the watch actions, the removals).
- bb1393c feat: introduce batch machine for handling multiple rule failures (lane B's step 2: the panel and the chat, the smaller batch, the new pane rows, the `BATCH_MACHINE` fixture).
- 8f535e7 contains the rest of step 2, step 3 and the step 4 docs and regression, including removal of the unused Wi-Fi strings and the stray probe test.
- fb5f89c (the ChatGPT Keychain item) landed between them and is not part of this work.

### The in-app set

- `FIX_CATALOG` (`apps/desktop/src-tauri/src/fix/catalog.rs`) holds five rows, all at user level: TL-MAC-013, 025, 029, 030 and 032. The core rules carry `fix.apply.kind: "in_app"` for the same five. `Privilege` has one value, `User`.
- `batchable` is 013, 030 and 032.
- `FixBin` holds five binaries: `defaults`, `launchctl`, `chmod`, `ssh-keygen`, `osascript`.
- The 13 pane routes (002, 003, 007, 008, 009, 015, 016, 019, 020, 021, 022, 033, 034) are `deep_link` with `watchEvery` 3, `reveal` null and `guided.verb` "Show me where". 020's `guided.where` is two sentences: it says to switch Remote Management off first.
- The 3 by-hand rules (011, 017, 024) are `manual` with `watchEvery` 3 and `guided.verb` "Details"; `reveal` is "plist" for 024 and null for 011 and 017.

### The watch set

- `WATCH_CATALOG` holds `watch.stop_user_agent` only: `launchctl bootout gui/<uid> <plist>`, exit 3 tolerated. The plist may sit in `~/Library/LaunchAgents` (owned by the person) or in `/Library/LaunchAgents` (`run::plist_dirs`), so rule 5's "an agent in the person's own folder" is wider in the code: the fishy flow stops anything but a `system_daemon` (`useFishy.ts`).
- A system daemon gets no row: the fishy flow says it cannot stop it (`FISHY_PANES.stop.bodyDaemon`) and reveals its plist in Finder through 023 or 024.
- `act.disconnect_network` and `act.reconnect_and_watch` open `network`; `act.block_incoming` opens `firewall`. The wired recover screen also opens `network` after the 2026-10-23 containment correction.

### Removed

- Rust: `fix/admin.rs`, `fix/admin_authorization.rs` (`AS_ROOT`, `CREDENTIAL_TTL`, `end_session`), `fix/admin_osascript.rs` and the `admin-osascript` feature, `fix/account_policy.rs`, `fix/quarantine.rs`, `REVERT_CATALOG`, `RESTORE_CATALOG`, the three `quarantine_*` commands, `prompt_for`, the admin phase of `fix/batch.rs`, the `share` and `revert` wire choices, the `security-framework` crate, `tests/fix_no_disk.rs`, and the `FixBin` entries only admin rows used (`socketfilterfw`, `sysadminctl`, `sharing`, the ARDAgent `kickstart`, `networksetup`, `mv`, `pwpolicy`).
- Desktop: the seven unused `FISHY` strings that promised in-app Wi-Fi changes, `components/PolicyUndo.tsx`, `screens/MovedAside.tsx`, and in `components/fix-copy.ts` `PASSWORD_SENTENCE`, `NO_PASSWORD_SENTENCE`, the closed-dialog and wrong-password lines and the `waiting_for_password` phase.
- Core: `needsPassword`, and the `FixApplyChoice` values `share`, `plist` and `account_policy`.
- `tests/fix_no_shell.rs` now forbids `/bin/sh`, `do shell script`, `with administrator privileges`, `AuthorizationExecuteWithPrivileges`, `AuthorizationCreate`, `security_framework`, `/usr/sbin/chroot` and `sudo` in every non-test file of `src/fix`, asserts the five removed modules do not exist, and asserts `Cargo.toml` names neither `admin-osascript` nor `security-framework`.
- Rule 6 said `quarantine::ROOT` may stay. It did not: `quarantine.rs` is gone, and `removal.rs` names the folder with its own `QUARANTINE` constant, so a folder an earlier build filled is still kept.

### Kept for old journal lines

- `FixError::WrongPassword` and `FixError::PreconditionChanged` in Rust (`fix/mod.rs`), and `wrong_password` in core's `FixError` (`ports/fix-port.ts`, `journal/types.ts`, `chat/input.ts`). No V1 row produces either. `fixErrorCopy` gives `wrong_password` the `command_failed` copy, and `activityWord` reads it as stopped, like `cancelled`.
- The Rust journal words (`journal.rs`): `FixBackend` keeps `authorization` and `osascript` beside `user`, `ExitWord` keeps its five words, the `admin` fields stay on fix and batch lines, and `WatchActionId` keeps the five earlier `watch.*` ids. Core mirrors them in `FIX_BACKENDS` and `EXIT_WORDS`.
- The batch wire keeps `excluded`, always empty.
- The pane-route rules keep their administrator lines in `fix.commands` as display text.

### Open items

- The Network URL and AirDrop URL were opened on macOS 27.0.1 on 2026-10-21. They reached Network and AirDrop & Continuity. The Firewall route now opens Network, with instructions to select Firewall, matching Apple's guide. See QA-REPORT, "Release readiness and native Settings routes".
- The native pane probes covered all 14 route names. The Apple Intelligence route opened Siri, but its model controls remain unverified. App-triggered navigation, rechecks after a settings change, and all five in-app fixes still need end-to-end verification.
- In-app admin fixes after V1: `docs/archive/DESIGN-ADMIN-HELPER.md`.
