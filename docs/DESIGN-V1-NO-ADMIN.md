# V1 runs no administrator command

Status: design, 2026-10-21, decided by the owner in session talos-labs-02 ("yes" to the plan below). Supersedes the admin path of docs/DESIGN-ADMIN-DIALOG.md for V1. In-app admin fixes return after V1 through docs/DESIGN-ADMIN-HELPER.md.

## Why

The admin fixes do not work. `AuthorizationExecuteWithPrivileges` starts the tool with root's effective uid and the person's real uid. socketfilterfw, sharing and launchctl check the real uid and refuse ("Must be root to change settings."). The journal shows TL-MAC-002 failing with a nonzero exit on 2026-10-20. The `AS_ROOT` wrapper (`/usr/sbin/chroot -u root -g wheel / /usr/bin/env -i ...`) is killed with signal 9 on macOS 27.0.1 before the tool starts (journal, 2026-10-21 11:51:54Z and 11:52:05Z). The owner chose the recommended, future-proof and cleanest route: no admin command from the app in V1, the broken code removed, a privileged helper after V1.

## Rules

1. Nothing in the app runs as root or raises the administrator dialog. No `AuthorizationExecuteWithPrivileges`, no `AS_ROOT`, no osascript admin fallback.
2. The 13 password fixes with a Settings pane become pane routes (`fix.apply.kind: "deep_link"`): 002, 003, 007, 008, 009, 015, 016, 019, 020, 021, 022, 033, 034. `pane` is the rule's `settingsPane`; `watch` is the sections its in-app row rechecked; `watchEvery` 3; `reveal` null. `guided.verb` is "Show me where", `guided.where` one sentence of where to click (new copy, within the guided-strings rules), `guided.done` unchanged.
3. The 3 password fixes without a pane become by-hand rules (`kind: "manual"`): 011, 017, 024. `watch` is the sections they rechecked, `watchEvery` 3, `reveal` "plist" for 024 and null for 011 and 017. `guided.verb` "Details", `guided.where` null. Their `fix.steps` are the by-hand route; check each still reads true without an in-app fix.
4. The 5 fixes that need no password stay in the app: 013, 025, 029, 030, 032. The batchable set becomes the batchable ones among them (013, 030, 032).
5. The watch's admin actions become pane routes. `act.disconnect_network` and `act.reconnect_and_watch` open the Network pane; `act.block_incoming` and the recover screen's "allow incoming" open the Firewall pane. `act.stop_background_program` keeps `watch.stop_user_agent` for an agent in the person's own folder; for a system daemon it reveals the plist and gives the advice line, with no admin row. `WATCH_CATALOG` keeps `watch.stop_user_agent` only.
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
