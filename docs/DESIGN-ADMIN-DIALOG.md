# The administrator dialog: what it is and how to change it

Superseded for V1 by `docs/DESIGN-V1-NO-ADMIN.md` on 2026-10-21: the app runs no administrator command and the Route C code is removed. This document is kept as the record of Route C.

Status: Route C built 2026-10-18, see section 11. Written 2026-10-18 against macOS 27.0.1 on the owner's Mac. Companion to `docs/SECURITY-MODEL.md` Boundary 4 and `docs/SIGNING.md`.

## 1. What the owner said

> in addition, this is not creating a lot of confidence, how can we avoid this message?

The dialog, as the owner saw it on an admin fix from the unsigned dev build (`pnpm desktop`, which runs the bare binary `apps/desktop/src-tauri/target/debug/talos-desktop`):

> Allow administrator access for a script started by "talos-desktop"?
> This will allow the script to access and modify your data, files, and settings on this Mac.
> Apple could not verify this script is free of malware that may harm your Mac or compromise your privacy.
> Enter your password to continue with the script.
> [Antoine Boxho] [Password] [Allow Access] [Don't Allow]

## 2. What the dialog is

It is macOS's own administrator password dialog, drawn by SecurityAgent for the right `system.privilege.admin`. The fix engine raises it from `apps/desktop/src-tauri/src/fix/privileged.rs`: `admin_source` (line 43) builds `do shell script "<lines>" with prompt "<prompt>" with administrator privileges`, and `run_osascript` (line 202) spawns `/usr/bin/osascript` with that script on stdin. One osascript per plan or per batch, so one dialog per plan or batch. The prompt text is `prompt_for` in `fix/run.rs` (line 327, "Talos Labs wants to turn the firewall on.") or `prompt_for_batch` in `fix/batch.rs` (line 247, "Talos Labs wants to fix N things on this Mac.").

Every string in the dialog comes from SecurityAgent's English table, `/System/Library/Frameworks/Security.framework/Versions/A/MachServices/SecurityAgent.bundle/Contents/Resources/Localizable.loctable`, read with `plutil` on 2026-10-18. The table explains each clause.

### "a script started by talos-desktop"

authd keeps a fixed list of interpreter paths (`/bin/sh`, `/bin/bash`, `/bin/zsh`, `/usr/bin/osascript`, `/usr/bin/perl`, `/usr/bin/python3`, `/usr/bin/ruby`, `/usr/bin/swift` and a few more; `strings` on `Security.framework/Versions/A/XPCServices/authd.xpc/Contents/MacOS/authd`). When the process asking for the right is one of those, SecurityAgent uses the script wording and names the interpreter's parent process. The process asking here is `/usr/bin/osascript`, so every caller of this path gets "a script started by", signed or not.

The name is the parent's display name. The dev binary has no bundle (`codesign -dv apps/desktop/src-tauri/target/debug/talos-desktop`: `Signature=adhoc`, `Info.plist=not bound`, `TeamIdentifier=not set`), so macOS falls back to the executable name, `talos-desktop` (the `[[bin]] name` in `apps/desktop/src-tauri/Cargo.toml` line 16). A bundled build is named by `productName`, "Talos Labs" (`apps/desktop/src-tauri/tauri.conf.json` line 3).

### "This will allow the script ... Apple could not verify this script is free of malware"

The script variant has exactly one body string, stored under one key, both sentences joined by a newline:

> This will allow the script to access and modify your data, files, and settings on this Mac.\nApple could not verify this script is free of malware that may harm your Mac or compromise your privacy.

There is no script body without the malware sentence. On macOS 27 the sentence is unconditional for an osascript caller. Signing and notarising the app changes "talos-desktop" to "Talos Labs" and nothing else on this path.

The app variant is different. It has a body of its own, `This will allow “%1$@” to access and modify your data, files, and settings on this Mac.`, and the not-verified sentences are separate keys (`Apple could not verify this app is free of malware...` and the two-sentence `Apple has not verified this app is free of malware... Only allow administrator access if you trust this app and the source you downloaded it from.`). SecurityAgent picks between them on notarisation (`_clientNotNotarized`, `showNotarizationWarning`, the log line `AEWP notarized %d, biometry prohibited %d`). So an app client that is notarised gets a body with no warning; an app client that is not gets one of the two warnings.

### "Enter your password to continue with the script"

The script variant's password line. The app variant reads `Enter your password to continue with “%1$@”.` or, for a notarised client, `Touch ID or enter your password to continue with “%1$@”.` Touch ID is offered only to notarised app clients; an osascript caller never gets it.

### Where "Talos Labs wants to turn the firewall on." went

Nowhere. No string in the script variant has a slot for caller text. The `with prompt` parameter is still documented by StandardAdditions and still sent (`AGENT_HINT_CUSTOM_PROMPT`), but macOS 27's layout ignores it for script clients. SecurityAgent also logs `Custom title ignored, client not signed`, so even for an app client the prompt text is not promised on an unsigned build. On Monterey through Sequoia the same path showed `osascript wants to make changes.` with the prompt text under it (Apple forum thread 695616); the macOS 26 wording was not found.

## 3. What cannot change

The password dialog itself stays. `docs/SECURITY-MODEL.md` line 231 ("The app cannot run as root, cannot start a privileged helper, and cannot keep an authorization between plans. Each admin plan, single or batch, is one dialog, answered by the user to macOS") and line 311 ("Run as root, prompt for `sudo`, or draw its own password field") rule out every password-free route: a cached authorization, a standing helper, sudoers, the `user name` and `password` parameters of `do shell script`, `sudo -A` with an askpass helper. Each of those would also be worse for the buyer: the password dialog is the one brake the person can see macOS itself apply.

What can change: who the dialog names, whether it says "a script", whether the malware sentence appears, and whether Touch ID is offered.

## 4. The three routes

### Route A: sign and notarise, keep osascript

Dialog after, opened from Finder as a notarised `Talos Labs.app`:

> Allow administrator access for a script started by "Talos Labs"?
> This will allow the script to access and modify your data, files, and settings on this Mac.
> Apple could not verify this script is free of malware that may harm your Mac or compromise your privacy.
> Enter your password to continue with the script.

Work: about one day once the Apple Developer Program membership exists (certificate, entitlements plist, one build, the checks in section 6), plus the first notarisation wait, reported from minutes to hours for a new bundle id.

Signing requirement: Developer ID Application certificate, USD 99 a year.

Security model: no change. Boundary 4 is untouched.

Verdict: necessary but not sufficient. The refuters checked the string table: the script body carries the malware sentence unconditionally, so the sentence the owner reacted to stays and the title still says "a script". Buy the certificate anyway, for the reasons in section 5, but do not expect it to fix this dialog on its own.

### Route B: a privileged helper through SMAppService

Dialog after: no per-fix dialog in its plain form. Instead, once per install, the "Background Items Added" notification ("'Talos Labs' added items that can run in the background for all users. Do you want to allow this?"), then a trip to System Settings > General > Login Items & Extensions > Allow in the Background, where the toggle asks for the administrator password. From then on a Swift daemon runs as root with the catalogue compiled in and the app sends it a rule id over XPC.

Work: about ten working days solo after the certificate (Swift daemon with the embedded `FIX_CATALOG` and `WATCH_CATALOG` tables and a `posix_spawn` runner, `NSXPCListener` with an audit-token check against the Team ID, bundle layout and plist under `Contents/Library/LaunchDaemons`, the register and approval flow in the UI, contract tests pinning the Swift table to `catalog.rs`, BTM debugging on a clean VM). None of it can start or be tested on the current build: `ServiceManagementMutationAdmission` refuses ad-hoc signed daemons.

Signing requirement: Developer ID on both the app and the daemon, same Team ID.

Security model: Boundary 4 is rewritten. `docs/SECURITY-MODEL.md` line 231 (no root, no helper) and line 311 (never run as root) become false. The "Known limits" section (line 321) gains a standing root process and a Login Items toggle that silently disables every fix when switched off. The one-dialog-per-batch story at line 219 becomes one XPC call per row.

Verdict: refused for now. The refuters struck the password-free form (option a) outright: it removes the macOS dialog as the brake and leaves the in-app sheet, which lives in the same WKWebView, as the only confirmation. The form that keeps a password per fix through a custom right (option b) adds a root daemon and a System Settings approval to get the same wording Route C gets without either. For a EUR 24 app from an unknown brand, "allow in the background, for all users" is the pattern `docs/SIGNING.md` already calls malware-shaped. `docs/DESIGN-V03.md` line 736 keeps it out of scope; leave it there.

### Route C: Authorization Services from the app itself

Replace the osascript middleman with the API it already uses underneath. `security authorizationdb read system.privilege.admin` says the right is "Used by AuthorizationExecuteWithPrivileges(...)", and StandardAdditions imports `_AuthorizationExecuteWithPrivilegesInternal`, `_AuthorizationCreate` and `_AuthorizationCopyRights`. The app calls `AuthorizationCreate`, `AuthorizationCopyRights` on `system.privilege.admin` with `kAuthorizationFlagInteractionAllowed | kAuthorizationFlagExtendRights`, then `AuthorizationExecuteWithPrivileges` once per catalogue step with the step's absolute `FixBin` path and its bound argv. The authorization client is then the Talos Labs process, not an interpreter, so SecurityAgent uses the app variant.

Dialog after, on today's bare dev binary (ad-hoc, no bundle):

> Allow "talos-desktop" administrator access to your Mac?
> This will allow "talos-desktop" to access and modify your data, files, and settings on this Mac.
> Apple could not verify this app is free of malware that may harm your Mac or compromise your privacy.
> Enter your password to continue with "talos-desktop".

Dialog after, on an unsigned bundle from `pnpm --filter @talos/desktop desktop:app`: the same with "Talos Labs" in place of "talos-desktop".

Dialog after, on a notarised `Talos Labs.app` opened from Finder:

> Allow "Talos Labs" administrator access to your Mac?
> This will allow "Talos Labs" to access and modify your data, files, and settings on this Mac.
> Touch ID or enter your password to continue with "Talos Labs".

Two details are not confirmed until the probe in section 5 runs: which of the two app titles macOS 27 uses (`Allow “%1$@” administrator access to your Mac?` or `Allow administrator access for “%1$@”?`), and which of the two not-verified sentences the unsigned build gets, possibly behind an extra confirm step (`_notarizationWarningConfirmed`). Nobody has seen the custom prompt text on an unsigned app client on macOS 27, so the Talos sentence is not promised on the dev build.

Work: two to three days, no certificate needed to start.

- Add `security-framework = "3"` to `apps/desktop/src-tauri/Cargo.toml`. Version 3.7.0 is already in `Cargo.lock` (line 3411) as a Tauri dependency, so no new code enters the build. The safe API is `security_framework::authorization::Authorization::new`, `AuthorizationItemSetBuilder::new().add_right("system.privilege.admin")`, and `execute_with_privileges_piped(path, args, Flags::DEFAULTS)`.
- In `privileged.rs`, replace `run_osascript` with: one `Authorization` per plan or batch, created at the start, dropped with `kAuthorizationFlagDestroyRights` at the end, never stored in `Running` or the `PlanStore`; one launch per catalogue step with the absolute path and argv; stdout read from the pipe to EOF. No `/bin/sh`. `/bin/sh` is on authd's interpreter list and it is not known whether the tool path is classified, so the shell would risk bringing "a script" back; launching each step directly sidesteps the question and removes the product's only shell.
- `classify` changes shape: `errAuthorizationCanceled` (-60006) is `cancelled`; any other non-zero `OSStatus` from the authorization call is `command_failed` with step `None`. The wrong-password branch goes: the rule has `tries` 10000, so SecurityAgent retries inside the dialog instead of failing; `-60005` after three attempts was StandardAdditions behaviour.
- The exit status of each step is not returned by `AuthorizationExecuteWithPrivileges`, and the tool is not the app's child, so `waitpid` is not available. Per-step `command_failed` with a step index and the `|| test $? -eq N` tolerated exits cannot be reproduced without a shell. The recheck is already the verdict ("The engine never reports success on its own word", `SECURITY-MODEL.md` line 201), so the step index becomes `None` on this path and Developer mode shows "ran, recheck failed" in place of the step. The batch's `R i $?` marker lines (`batch.rs`) go for the same reason; each item's result is pipe EOF plus the recheck.
- No child pid. `Running.cancel` (`fix/plan.rs` line 194) cannot kill the dialog. The guided path already shows no cancel during the admin phase (`DESIGN-V03.md` line 137). The expert FixSheet's cancel while the dialog is open becomes "wait for the person to answer macOS"; cancelling between steps still stops the next launch.
- The right's credential lives 300 s (`timeout 300`, `shared false`). A batch that runs longer than that between launches may raise a second dialog. `batch_timeout` today allows up to 375 s for 17 items; keep it under 300 s or accept the re-prompt. In practice the 16 batchable rows run in seconds.
- The macOS 27 regression where `AuthorizationExecuteWithPrivileges` children no longer inherit `PATH` does not bite: every catalogue row uses an absolute path and `clean_command` already sets a fixed `PATH`.
- Keep the osascript source function behind a compile-time switch as a one-line fallback for the first release.

Signing requirement: none to run it. The `system.privilege.admin` rule checks no signature (`class user`, `group admin`, `authenticate-user true`). Notarisation is what removes the not-verified sentence and adds Touch ID.

Security model: Boundary 4 keeps every property and gains one. `docs/SECURITY-MODEL.md` line 206 ("Admin steps run through one `/usr/bin/osascript` per plan ... This is the one place the product runs a shell") becomes "one `AuthorizationRef` per plan or batch, one `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute path and argv, no shell". Line 207 ("never stores an authorization") becomes "holds one `AuthorizationRef` for the length of the plan and destroys it at the end; never between plans"; the wrong-password sentence goes. Line 219 (batch through one osascript, the `R` marker lines) becomes one ref and one launch per item. Line 231 stays true: one dialog per plan or batch, answered to macOS. Line 314 ("Run a shell, except the `sh` inside `do shell script`") loses its exception: the product runs no shell. Add a note that `AuthorizationExecuteWithPrivileges` is deprecated since 10.7, still exported by the macOS 27 SDK (`Authorization.h` line 427), logged by Apple's client code as "will be removed soon", and the same mechanism the osascript path rests on, so the move adds no dependency the product did not already have. A test should pin that two consecutive plans create two refs.

The model boundary is untouched: `fix_apply` still takes a catalogue id from a stored plan, the explainer never reaches the engine, `containsCommandText` stays.

Verdict: the route to take. It is the only one that changes the authorization client from osascript to Talos Labs without a certificate, the dev build can exercise it today, and it keeps every line of the security model that matters.

## 5. Recommendation, in order

First, this week, no money: run the probe. A 20-line Rust program (or a `#[test]` behind an `ignore` attribute) that calls `Authorization::new` with the right `system.privilege.admin` and `execute_with_privileges_piped("/usr/bin/true", [], Flags::DEFAULTS)`, run once from the bare debug binary and once from the unsigned bundle `pnpm --filter @talos/desktop desktop:app` produces. Read the real macOS 27 wording for the app variant: the title form, which not-verified sentence, whether there is an extra confirm step, whether the `kAuthorizationEnvironmentPrompt` text shows anywhere. Record the text in `docs/SIGNING.md`. The Terminal comparison some research proposed (`osascript -e 'do shell script "true" with administrator privileges'`) tells nothing: osascript stays the client, so the script variant appears whatever Terminal's signature is.

Second, two to three days: move `privileged.rs` to Route C as specified above, update `SECURITY-MODEL.md` lines 206, 207, 219 and 314, `DESIGN-V03.md` lines 13, 109 and 376 to 392 (they describe the osascript child), and the copy in section 8. The owner then sees "Allow "talos-desktop" administrator access" on his own dev build, with no "script" wording.

Third, when ready to ship: buy the Apple Developer Program, follow the checklist in section 6, and run the first-signed-build checks in section 9. Only a notarised build removes the not-verified sentence and offers Touch ID. The certificate is worth buying for three further reasons that have nothing to do with this dialog: TCC rows keyed on an ad-hoc signature change on every rebuild so Full Disk Access is silently lost; the kernel returns an empty socket table to ad-hoc processes so rules 018 to 022 stay `unknown` (`docs/notes/socket-table-signing.md`); and a registered bundle is what the notification banner names.

Never: a password-free fix path. No SMAppService daemon, no cached authorization, no sudoers line, no `user name` or `password` parameters, no `sudo -A`. Each breaks line 231 or 311 of the security model and each makes the product look more like the thing it checks for.

## 6. Checklist for the signing route

Exact commands. The variable names were verified against the installed `@tauri-apps/cli` 2.12.3 in `docs/SIGNING.md`.

1. Enrol at developer.apple.com/programs/enroll, USD 99 a year, as Account Holder. Only an Account Holder or Admin can create a Developer ID certificate.

2. Certificate: Xcode > Settings > Accounts > Manage Certificates > + > Developer ID Application. Then

   ```sh
   security find-identity -v -p codesigning
   # 1) ABCD... "Developer ID Application: Antoine Boxho (TEAMID)"
   ```

   The quoted name is the signing identity. The ten characters in brackets are the team id.

3. Notarisation credentials: an app-specific password at account.apple.com > Sign-In and Security > App-Specific Passwords, or an App Store Connect API key (Integrations > API keys, download the `.p8`).

4. Entitlements: create `apps/desktop/src-tauri/Entitlements.plist` with one key, `com.apple.security.automation.apple-events` set to true, for the login-items collector's Apple events through the child osascript. Under `bundle.macOS` in `apps/desktop/src-tauri/tauri.conf.json` add `"entitlements": "Entitlements.plist"`. Leave `hardenedRuntime` at its default `true` and `signingIdentity` at `null`; the identity comes from the environment so the repo carries no team value. `apps/desktop/src-tauri/Info.plist` already carries `NSAppleEventsUsageDescription`. After Route C the admin path goes through Authorization Services, not Apple events, so it needs no entitlement.

5. Build:

   ```sh
   rustup target add aarch64-apple-darwin x86_64-apple-darwin
   export APPLE_SIGNING_IDENTITY="Developer ID Application: Antoine Boxho (TEAMID)"
   export APPLE_ID="you@example.com"
   export APPLE_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   export APPLE_TEAM_ID="TEAMID"
   pnpm desktop:build --target universal-apple-darwin --bundles app,dmg
   ```

   No `--` before the flags; Tauri hands everything after `--` to `cargo build`. Tauri runs `beforeBuildCommand`, signs `talos-ai` and the app with the hardened runtime and a timestamp, builds and signs the DMG, runs `xcrun notarytool submit --wait`, then `xcrun stapler staple`. `--skip-stapling` submits without waiting; staple on a later build.

6. Verify, in `apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/macos`:

   ```sh
   codesign -dv --verbose=2 "Talos Labs.app"                              # Authority=Developer ID Application, flags include runtime
   codesign -d --entitlements - "Talos Labs.app"                           # the apple-events key, no get-task-allow
   codesign -dv --verbose=2 "Talos Labs.app/Contents/MacOS/talos-ai"      # same identity and runtime flags
   lipo -archs "Talos Labs.app/Contents/MacOS/talos-ai"                   # x86_64 arm64
   spctl -a -vv -t install "Talos Labs.app"                                # source=Notarized Developer ID
   xcrun stapler validate "Talos Labs.app"
   ```

   If notarisation rejects:

   ```sh
   xcrun notarytool history --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD"
   xcrun notarytool log <submission-id> --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD"
   ```

7. Test on this Mac: copy `Talos Labs.app` to `/Applications` and open it from Finder, not from Terminal, so the dialog is attributed to the bundle. Run one admin fix and read the dialog. Open System Settings > Privacy & Security > Full Disk Access and confirm the row reads "Talos Labs". Run a check-up and confirm the listeners, remote access and file sharing sections are checked rather than "Couldn't check". Trigger a watch notification and read the sender. Record the results in `docs/SIGNING.md` and `docs/notes/socket-table-signing.md`.

8. Dev loop. `pnpm desktop` (tauri dev) never signs and never bundles, so it keeps showing "talos-desktop". For a bundle that is named "Talos Labs" without a certificate:

   ```sh
   pnpm --filter @talos/desktop desktop:app
   ```

   That is `tauri build --debug --bundles app` followed by `open "src-tauri/target/debug/bundle/macos/Talos Labs.app"` (`apps/desktop/package.json` line 12). Without `APPLE_SIGNING_IDENTITY` it is unsigned, so the not-verified sentence stays. With the variable set and no notarisation variables, Tauri signs and skips notarisation; whether a Developer ID signature alone removes the sentence is an open question (section 9). To get the socket table back on a debug binary, re-sign it by hand as `docs/notes/socket-table-signing.md` describes: `codesign -s "Developer ID Application: <name>" --options runtime apps/desktop/src-tauri/target/debug/talos-collect`.

## 7. Open questions for the owner

1. Buy the Apple Developer Program now (USD 99 a year) or after Route C lands? Route C needs no certificate; the clean dialog needs both.
2. Accept the Route C trade on step reporting: no exit code per step, so a failed admin step is reported as "recheck failed" with no step index, and Developer mode loses the step number. The alternative, `/bin/sh -c` with a printed status line, keeps the shell the model would rather not have and risks the "script" title.
3. Accept that the expert FixSheet cannot cancel while the macOS dialog is open on Route C; the person answers macOS. The guided path already behaves this way.
4. Keep `batch_timeout` under 300 s, or accept that a very long batch may raise a second dialog.
5. Confirm the helper (Route B) stays out of scope. If a later product decision wants fixes with no password at all, that is a different product and a rewritten Boundary 4.
6. Who runs the probe in section 5, and when. It raises one password dialog on the owner's screen.

## 8. Copy that is wrong today and changes with Route C, not with signing

- `apps/desktop/src/components/fix-copy.ts` line 5, `PASSWORD_SENTENCE`: "The dialog is macOS's own and may name osascript." On macOS 27 the dialog names the app and says "a script started by". Because `minimumSystemVersion` is 26.0 and the macOS 26 wording is unknown, the new sentence should not quote exact wording. Proposed: "macOS will ask for your administrator password. The dialog is macOS's own; on an unsigned build it says Apple could not verify this app. Talos Labs never sees the password." Keep "Talos Labs never sees the password".
- `docs/SECURITY-MODEL.md` line 199 repeats that sentence; lines 206, 207 and 219 describe the osascript child and the prompt text as if it were shown.
- `docs/DESIGN-V03.md` line 13 ("All admin lines run in one `osascript` child"), line 109 ("the osascript child is running") and lines 376 to 392 (the `item_block` script and the `R` markers).
- `docs/SIGNING.md` line 83: the "first signed build" list should not expect the malware sentence to vanish on the osascript path; on macOS 27 it is unconditional there.
- `apps/desktop/src/guided/copy.ts` line 52 ("That is macOS asking, not me, and I never see it") stays true on every route.
- `docs/TASKS.md`: add this request as a row (asked 2026-10-18, state designed, this file).

## 9. What only a real signed build can verify

- That a notarised Developer ID bundle calling Authorization Services gets the app body with no not-verified sentence, and Touch ID. Inferred from SecurityAgent's string table and selectors and from one third-party report on 27.0.1, not seen on this Mac.
- Whether a Developer ID signature without notarisation (the `desktop:app` dev loop with `APPLE_SIGNING_IDENTITY` set) already drops the sentence, or only a stapled ticket does. The wording points at notarisation.
- Which title form macOS 27 uses for the app variant, and whether `kAuthorizationEnvironmentPrompt` text appears anywhere on a signed client (`Custom title %@ used` versus `Custom title ignored, client not signed` in SecurityAgent). The probe in section 5 answers this for the unsigned case.
- Whether the unsigned app client gets the one-sentence or the two-sentence warning, and whether `_notarizationWarningConfirmed` adds a confirm step.
- Whether the login-items collector's child osascript needs `com.apple.security.automation.apple-events` under the hardened runtime, as `docs/SIGNING.md` already flags.
- The socket table from the signed `talos-collect` itself; the measurement in `docs/notes/socket-table-signing.md` used another Developer ID process.
- The notification banner's sender name on a registered bundle.
- Whether macOS 26 shows the same dialog as 27 or the older `osascript wants to make changes.` form. No source either way; the product's minimum is 26.0.

## 10. Claims from the research that were refused

Kept out of the routes above, with the reason.

- "Signing and notarising removes the malware sentence on the osascript path." Refused: the script body is one string with the sentence in it; authd classifies the client by path and osascript is on the list.
- "Run `osascript -e 'do shell script ... with administrator privileges'` from Terminal to see what a notarised caller gets." Refused: osascript stays the client, so the test shows the script variant and says nothing about notarisation.
- "Route C launches `/bin/sh -c <script>`." Refused: `/bin/sh` is on authd's interpreter list, it is unknown whether the tool path is classified, and the catalogue is already program plus argv so the shell adds only a parsing layer between root and the catalogue text.
- "Route C shows the Talos sentence (`with prompt` text) on the current build." Refused: SecurityAgent logs `Custom title ignored, client not signed`; the only report of the custom prompt on 27 is from a notarised build.
- "An SMAppService helper with no per-fix password (option a)." Refused: it removes the macOS dialog as the brake and leaves the WKWebView sheet as the only confirmation; the Team ID check on the XPC listener cannot tell the main executable from in-process code.
- "A custom right with description 'Talos Labs wants to change a security setting.'" Refused: holding a right runs nothing, so it needs the daemon; the macOS 27 titles are the "Allow ... administrator access" forms and no third-party right description has been observed on 27.
- "A helper accepting `{ ruleId, choice }` with a key path." Refused: rules 029 and 030 are user-level rows; a root helper taking a path under `~/.ssh` would move a user-level operation to root and open a TOCTOU window the current design does not have. If a helper is ever specified it carries admin rows only.
- "`classify` keeps its wrong-password branch on Route C." Refused: the rule has `tries` 10000, so the dialog retries; `-60005` after three attempts was StandardAdditions behaviour.
- "`security-framework` is already a dependency." Corrected: it is transitive in `Cargo.lock` and must be added to `Cargo.toml`.
- "AEWP's deprecation is a risk specific to Route C." Corrected: StandardAdditions imports the internal form of the same function, so the osascript path rests on it too.

## 11. As built

Route C landed on 2026-10-18 in `apps/desktop/src-tauri/src/fix/`. Verified with `cargo fmt`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (527 lib tests, 65 in `fix::`), and the same clippy and fix tests with `--features admin-osascript`. The real dialog was not raised when the code landed; the two ignored probes below are what turn "exported" into "working".

### As built, one ask per session, 2026-10-19

Owner feedback on the live build, 2026-10-19: "talos keeps asking for the password when checking the settings, this should be a one time ask". Until then the backend created one `AuthorizationRef` per plan or batch, so every follow-up fix asked again. It now keeps one reference for the app session. The rule: the first admin action after launch creates the reference, and that is when macOS asks; every later plan, batch or single fix reuses it; each catalogue step is still one `AuthorizationExecuteWithPrivileges` through that reference; nothing runs without the person's tap in the app. In plain words for the owner: macOS asks once. Its answer is good for five minutes from the moment it was typed. The first admin action after those five minutes asks once more, and so does a batch too long to fit in what is left of them.

The reference is destroyed with `kAuthorizationFlagDestroyRights` at these points. On quit, when the exit path calls `fix::admin::end_session()`; `lib.rs` calls it from its `RunEvent::Exit` arm before `end_chat_at_exit`; a plan still in flight or a dialog still open at that moment is left to the process exit, after which authd reclaims the reference. On the credential clock (`CREDENTIAL_TTL`, 290 s from the ask): a plan that starts with less clock left than its own budget (its steps times the 15 s step budget plus the 2 s reap, plus 5 s: the engine's own deadline formula, `Budgets::job`) drops the kept reference and asks again under the 120 s dialog budget, so a batch started late in the window never dies of `timeout` ten seconds in; one step needs 22 s, and a 17-step batch needs 294 s, more than the whole clock, so a batch that size always asks; a launch coming due past the clock mid-plan still stops the job with `timeout`, as before, and drops the reference. On a launch that reports macOS no longer honours the reference: `errAuthorizationDenied` -60005 or `errAuthorizationInvalidRef` -60002 fails the item with its step and stops the job with `command_failed`; `errAuthorizationCanceled` -60006 at launch is `cancelled`. On a late answer: a dialog answered after the 120 s budget runs nothing and keeps nothing, as before. A cancel, a failed tool, a held pipe, a non-zero exit and the busy guard keep the session. The trampoline's own refusal comes back as the launch's status (its `fail()` writes the OSStatus to the notify pipe before it exits), so no exit word is read as a refusal.

The reference still never crosses a thread. One session thread (`talos-admin`, spawned at the first run) owns it, takes one job at a time from the engine over a channel, and drops it when the orders channel closes with the backend; `Authorization` is still `!Send`, so the compiler still enforces this. The busy guard, the dialog timeout on an ask, the per-step reaping and the cancel semantics are unchanged. The osascript fallback is unchanged and asks per plan by nature: one `do shell script ... with administrator privileges` per plan or batch. This supersedes the "per plan" parts of the bullets "Destroy on every exit", "The credential clock" and "One live reference" below, and the "two plans two refs" test in "Tests". The tests in `tests_admin.rs`: `three_steps_run_in_order_and_two_plans_and_a_single_fix_share_one_session`, `a_cancel_during_the_second_plans_step_wait_keeps_the_session_for_the_third`, `a_plan_past_the_credential_clock_asks_again`, `a_job_with_less_clock_left_than_its_budget_asks_again_before_launching`, `no_launch_after_the_credential_clock_and_the_session_is_destroyed`, `a_launch_macos_refuses_drops_the_session_and_the_next_plan_asks_again`, `a_refused_or_failed_dialog_launches_nothing`, `an_unanswered_dialog_is_a_timeout_and_a_late_answer_runs_nothing`, `a_crashed_worker_is_command_failed_and_still_destroys_the_session`. The sheet's sentence is now "macOS may ask for your password." (`PASSWORD_SENTENCE` in `fix-copy.ts`). Still to verify on a real Mac: a second admin fix within five minutes of the first shows no dialog; one after five minutes shows one dialog; a batch started near the end of the five minutes asks before it launches.

### Files

- `fix/admin.rs`: the `AdminBackend` trait, `AdminStep`, `AdminItem` (built from a plan by `AdminItem::from_plan`), `AdminJob` (items, prompt, `dialog_timeout`, `step_timeout`), `AdminItemResult` (`Done`, `Failed(Option<usize>)`, `NotRun`), `AdminReport` (per-item results plus the error that stopped the job), `classify_status`, and `default_backend()`, the one-line switch.
- `fix/admin_authorization.rs`: the `Launcher` trait (`authorize`, `launch`), `SecurityLauncher` over security-framework 3.7.0, the `Held` guard that frees the reference with `kAuthorizationFlagDestroyRights`, `check_step`, `CREDENTIAL_TTL`, and the sequencer `AuthorizationBackend<L>` with the worker thread. `Authorization` is the type alias over `SecurityLauncher`.
- `fix/admin_osascript.rs`: the moved osascript code (`sh_quote`, `as_quote`, `shell_line`, `admin_source`, `admin_source_batch`, `classify`, `item_block`, `batch_script`, `parse_markers`, `outcome_for_code`) and `OsascriptBackend`. Declared in `fix/mod.rs` as `#[cfg(any(test, feature = "admin-osascript"))]`, so the default build carries no shell text (`tests/fix_no_shell.rs` pins that for `privileged.rs`, `admin.rs`, `admin_authorization.rs`, `run.rs`, `batch.rs`).
- `fix/privileged.rs`: the user-level runner, `clean_command`, `finish`, and the timeouts `ADMIN_TIMEOUT` 120 s, `USER_TIMEOUT` 30 s, `STEP_TIMEOUT` 15 s, `batch_timeout(n)`. Nothing admin-specific is left.
- `fix/run.rs`: `apply` is a wrapper over `apply_with(..., backend)`. `fix/batch.rs`: `apply_batch` over `apply_batch_with(..., backend)`. `commands.rs` is untouched.
- `Cargo.toml`: `security-framework = { version = "3", default-features = false }` (already in `Cargo.lock` as a keyring dependency; its `authorization` module is gated on `target_os = "macos"` only, no cargo feature) and the feature `admin-osascript = []`.
- `tests_admin.rs`, `tests_batch.rs`, `tests_privileged.rs`, `tests/fix_no_shell.rs`.
- Docs: `docs/SECURITY-MODEL.md` Boundary 4 (the lines section 8 names, plus line 200 for `wrong_password` and the credential clock sentence in the dialog bullet) and `docs/DESIGN-V03.md` lines 13, 109, 137, 146 and 376 to 392 (the `fix_cancel` line now says "stops the next admin launch; kills a user-level child"). Lines 137 and 146 were outside the ones section 8 named; they describe the cancel copy and the batch safety argument and had to follow the backend.
- Not touched, for the owner: `commands.rs` line 340, where the `fix_cancel` doc comment still says "Kills the running child; the osascript dialog closes with it". Suggested text: "Sets the cancel flag; a user-level child is killed, an admin launch already running finishes and the next one is skipped." The next commit must also carry `fix/{mod.rs,batch.rs,run.rs,admin_osascript.rs,tests_batch.rs,tests_privileged.rs,tests_admin.rs}` and `tests/fix_no_shell.rs` together, because HEAD (`e1640d0`) holds a partial snapshot that does not build.

### The switch

`admin::default_backend()` returns a `&'static dyn AdminBackend`: by default a `LazyLock<Authorization>` (one instance for the process, which is what lets it refuse a second plan while a dialog is open); with the feature, a static `OsascriptBackend`. Fallback: `pnpm --filter @talos/desktop tauri dev --features admin-osascript`, or the same flag on `tauri build`. Until the owner has run the probes below on a real Mac, the osascript feature is the known-good configuration for a `tauri build`; the default `tauri build` is the authorization one.

### Trade-offs taken

- **Create does both.** The doc said `AuthorizationCreate` then `AuthorizationCopyRights`. The crate exposes no `copy_rights`, and `Authorization.h` names Create with `kAuthorizationFlagInteractionAllowed | kAuthorizationFlagExtendRights` as the way to obtain rights at creation, so `SecurityLauncher::authorize` is one `Authorization::new(rights, environment, flags)` call. That call is the dialog. The environment carries only `kAuthorizationEnvironmentPrompt` (`"prompt"`); never a user name or password item.
- **Destroy on every exit.** `Held(Option<Authorization>)` calls `destroy_rights()` in `Drop`, so success, cancel, timeout, a launch failure and a worker panic all end in `AuthorizationFree(kAuthorizationFlagDestroyRights)`. The guard is built inside `authorize` before it returns. `Authorization` has no `unsafe impl Send` in the crate, so the compiler enforces that it never leaves the worker thread and never reaches `Running` or the `PlanStore`.
- **The launch-failure step index.** A launch that fails (`-60031`, `check_step`, a missing program) is the one per-step failure the backend can name, so `Failed(Some(step))` is kept for it. A tool that holds its pipe past `STEP_TIMEOUT` is also `Failed(Some(step))` for its item, and the batch goes on to the next item instead of timing the job out: EOF means every holder of the write end closed, not that the tool exited, so a daemon left attached to the pipe must not sink the rest of the batch. A launch that returns `-60006` (a re-prompt the person closed) is `cancelled` and stops the job.
- **The exit status, by reaping the trampoline.** `AuthorizationExecuteWithPrivileges` returns no status, but the child it forks (`security_authtrampoline`, which execs the tool after `setuid`) is a child of this process. `SecurityLauncher::launch` lists this process's children with `proc_listchildpids` before and after the call; when exactly one child appeared, that is the trampoline and its pid rides with the pipe (`Launched { pipe, pid }`). After the pipe's EOF the worker reaps that pid with `waitpid(WNOHANG)`, polled every 50 ms for up to 2 s (`REAP_BUDGET`; the tool has exited or closed stdout by then, so the wait is short). Exit 0, or the step's `tolerate_exit` code, is `Done`; any other code or a signal is `Failed(Some(step))` and the batch goes on to the next item; a child still running 2 s after EOF is `Failed(Some(step))` like a held pipe. When the pid is unknown (no single new child: the listing failed or overflowed, or a collector forked in the same window) EOF alone is `Done`, as before; `ECHILD` from `waitpid` (reaped elsewhere) is treated the same. The engine's deadline for the worker is `step_timeout` plus 2 s per step plus 5 s, so 17 steps are 289 s, still under the 290 s credential clock. The bytes on the pipe are still discarded; no marker or status line is parsed, so nothing a tool prints can alter a result. A trampoline that refuses to exec exits non-zero, so the authd cdhash refusal seen on 2026-10-18 (trampoline authorised, tool never run, pipe closed) would now be `Failed(Some(step))` instead of `Done`; not yet observed on a real Mac. `WrongPassword` is never produced here (`tries 10000` keeps the retry inside the dialog); the variant stays for the fallback and the frontend.
- **The worker thread and the two budgets.** `run` spawns one worker that authorizes, then launches every step in order and reads each pipe to EOF with `poll` in 200 ms slices. The engine thread waits up to `dialog_timeout` (120 s) for the worker's "dialog answered" message, then up to `step_timeout` times the step count plus 5 s for the report. The two threads share one phase word (`WAITING`, `ANSWERED`, `ABANDONED`). The worker moves it to `ANSWERED` with a compare-exchange right after `authorize` returns; if the engine's dialog timeout moved it to `ABANDONED` first, the worker drops the session and launches nothing. If the answer won the race, the engine's timeout falls through to the step phase instead of reporting `timeout`, so the engine never reports `not_run` for a step that launched. In the step phase the worker reads the phase before every launch and the engine sets `ABANDONED` before returning on its deadline. The dialog itself cannot be closed by the app and stays on screen.
- **The credential clock.** The right's credential lives 300 s from the answer (`timeout 300`, `shared false` in the authorization database). A launch after that would make the trampoline's own `AuthorizationCopyRights` raise a second dialog that neither cancel nor the engine's deadline can stop, and the tool would run as root whenever the person answered. The worker records `Instant::now()` when `authorize` returns and refuses every launch once 290 s (`CREDENTIAL_TTL`) have passed: the job stops with `timeout`, items already launched stay `done`, the rest `not_run`, and the reference is destroyed. The budgets keep the batch under the clock (17 steps at 15 s is 255 s), so this is the backstop, not the plan. A test with a 500 ms clock pins it.
- **A pipe that errors.** `read_to_eof` returns `Eof`, `Timeout` or `Error`. `Error` (a `poll` or `read` failure other than `EINTR` or `EAGAIN`) marks the step `Failed(Some(step))` like a held pipe, so a broken descriptor is never read as a finished tool. A test hands the worker the write end of a pipe whose read end is closed, which polls ready and reads `EBADF`.
- **One live reference.** `commands.rs` frees the running slot in the `PlanStore` as soon as `apply` returns, so after a dialog-phase timeout a second plan could be started while the stale dialog is still up. The backend, not `commands.rs`, enforces one live reference: while its previous worker is alive, `run` returns `busy` with every item `not_run` and does not authorize.
- **Cancel semantics.** `Running.cancel` sets the flag and kills nothing: `child_pid` is never set on this path by design: the tool runs as root and must not be killed mid-write, even though the trampoline pid is now known for the reap. The flag is honoured before every launch. It is not honoured inside a read: a tool already launched runs to EOF or to its 15 s budget, because dropping the pipe of a root tool mid-write would stop it with SIGPIPE at an unknown point. A cancel during the dialog waits for the person to answer macOS; the worker then launches nothing and reports `cancelled`. The expert FixSheet's abort already awaits the `fix_apply` promise, so the frontend matches.
- **A dead worker.** A panic in the worker drops the channel; the engine maps `Disconnected` to `command_failed` and keeps the per-item results it already received. The guard's `Drop` runs during the unwind.
- **PATH and the environment.** The doc's sentence "`clean_command` already sets a fixed `PATH`" is wrong for this path: `AuthorizationExecuteWithPrivileges` takes no environment, and Apple's `trampolineClient.cpp` forks and `execv`s the trampoline with no envp, so the root tool inherits whatever Finder or `pnpm desktop` gave the app. The app cannot clean it for that child. What holds is that every `FixBin::path` is absolute, so no launch needs `PATH`. Whether the macOS 27 trampoline strips anything, and whether `defaults` (HOME) or `launchctl` care, is on the list below. If it matters, the follow-up is a step-zero launch of `/usr/bin/env -i PATH=... <tool> <argv>`, a catalogue-shaped absolute program with literal argv and still no shell; `check_step` would need `/usr/bin/env` added to `FixBin::ALL` first.
- **Child ownership.** The doc said the tool is "not ours". Apple's client code forks the app and execs `/usr/libexec/security_authtrampoline`, which execs the tool, so the tool is a child of Talos Labs. Its pid comes from the children diff above and the worker reaps it after EOF, so a step that reached EOF leaves no zombie. `waitpid(-1)` is never used, and `reap` refuses a pid of 0 or below: those would steal the collectors' and sidecar's children. A step whose pid could not be named, or whose pipe timed out or errored, is not reaped and leaves one zombie until the app exits. `proc_listchildpids` returns a pid count, not a byte count like `proc_listpids`; a test pins the diff and the reap on real `/usr/bin/true`, `/usr/bin/false` and killed `/bin/sleep` children.
- **Tool stderr.** The pipe carries the tool's stdin and stdout; fd 2 is inherited from the app. Under `pnpm desktop` a tool's error line reaches the terminal; the app itself writes nothing.
- **One leaked `FILE*` per launch.** `execute_with_privileges_piped` takes `fileno(pipe)` into a `File` and never `fclose`s the stdio handle, so each launch leaks one stdio buffer of a few KB. The descriptor itself is owned and closed.
- **The `check_step` guard.** Before calling the crate, `SecurityLauncher::launch` refuses a program that is not one of `FixBin::ALL` paths and any argument containing NUL (the crate would silently drop such an argument and shift argv left). This is the engine-side half of "only compiled-in catalogue rows run"; the other half is `Bound::commands`.
- **Five admin steps tolerate exit 3**, not six: the sixth `tolerate_exit: Some(3)` in the catalogue is the user-level `watch.stop_user_agent`, which keeps its tolerance through `run_user`.

### Tests

`cargo test -p talos-desktop fix::` runs 72 tests without a dialog. `tests_admin.rs` drives `AuthorizationBackend<UnprivilegedLauncher>` with a launcher that spawns the program unprivileged and counts authorizes, launches and session drops: order, two plans two refs, a failed launch, a cancel between launches, a pipe held past the budget, a pipe that errors, the credential clock (`with_credential_ttl`, 500 ms), a refused dialog, a dialog timeout with the `busy` second plan and the late answer (the fake answers after 5 s and the test asserts both reports came back under 4 s), a crashed worker, `classify_status`, `check_step`. `tests_privileged.rs` pins that the osascript fallback hands a one-item job, batch or single, the plain script and a two-item job the marker script (`job_source`). `tests_batch.rs` drives `apply_batch_with` and `apply_with` over a scripted `FakeAdmin`. The moved osascript tests still run the real `/usr/bin/osascript` with `return "..."` scripts and `/bin/sh -c` on marker scripts, no dialog. The two ignored probes: `cargo test -p talos-desktop probe_real_dialog -- --ignored --nocapture` raises the real dialog once and runs `socketfilterfw --getglobalstate` as root through the backend; `probe_root_environment` calls the crate directly with `/usr/bin/env` and prints the variable names the root tool received (test-only; the product never launches `env` and never reads a pipe).

### Only on a real Mac

- `probe_real_dialog` from the bare dev binary and from the unsigned bundle (`pnpm --filter @talos/desktop desktop:app`): the title form, which not-verified sentence, any confirm step, whether the prompt text appears. Record the wording in `docs/SIGNING.md`.
- `probe_root_environment` once: what the macOS 27 trampoline passes through, and whether any tool needs `PATH` or `HOME` under it.
- One admin fix end to end (TL-MAC-002) and one batch with 019 (the `launchctl bootout` exit-3 case), followed by the recheck.
- 019, 020, 021 and 034 once each under the authorization backend, timing the pipe EOF: each step must return well under 15 s. `kickstart` (020, 021) is an Apple Perl script run by the kernel's shebang and restarts an agent; whether its children hold fd 1 is unknown.
- A cancel from the expert FixSheet while the dialog is open: the sheet waits; the answer runs nothing or runs the plan.
- 120 s unanswered: `timeout` reported, the dialog still on screen, a later answer runs nothing, and a second plan started meanwhile is `busy` rather than a stacked second dialog.
- `ps -o pid,ppid,stat,comm | grep Z` after a plan for zombie `security_authtrampoline` or tool rows.
- Where a tool's stderr goes for a Finder-launched bundle (`log stream --process "Talos Labs"`).
- The credential clock against the real database: a plan that waits past 290 s after the answer must report `timeout` with no second dialog, and one that launches at 280 s must still run without a re-prompt (the 10 s margin assumes the clock starts at the password, not at `AuthorizationCreate`'s return). `security authorizationdb read system.privilege.admin` first, in case the Mac's `timeout` is not 300.
