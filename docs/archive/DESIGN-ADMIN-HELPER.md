# The admin helper: remembering the administrator approval for a week

> Historical reference. This document records an earlier design or validation run. It is not the current setup or release policy. Start with the [documentation index](../README.md).

Status, 2026-10-21: the planned route for in-app admin fixes after V1 (owner, 2026-10-21; `docs/design/DESIGN-V1-NO-ADMIN.md`). Nothing is built. The eight changes of the 2026-10-19 review are written into the text below and still have to be applied when the helper is built. Section 2 describes the Route C engine that V1 removed, and section 5 quotes `docs/design/SECURITY-DETAILS.md` bullets that have changed since.

Status: PROPOSAL, 2026-10-19. Reviewed the same day by the watch-side session (talos-labs-77 owns `src-tauri/src/fix/**`): not for V1; a post-V1 option to put to the maintainer, with that review's eight changes applied below. Nothing is built. Nothing in the tree changes because of this document. It reopens Route B of `docs/archive/DESIGN-ADMIN-DIALOG.md` section 4, which was refused on 2026-10-18, and says what would have to be true to build it.

Each section marks what is a fact (read in the tree or in Apple's documentation, with the source) and what is a proposal.

## 0. Before building anything: measure the second ask

Since 194f0b4 the engine asks once per app session and runs the batch first. Measure on a signed build how often a second dialog appears in a normal check-up. If the only repeat is a walk step (a choice, a passphrase) reached more than five minutes after the batch, running the admin walk steps inside the first window is a far cheaper fix than sections 4 to 7 (days, not 8 to 12). Build the helper only if the measurement shows repeats that ordering cannot remove.

## 2. What happens today (facts)

- The fix engine asks macOS through Authorization Services (Route C, `apps/desktop/src-tauri/src/fix/admin_authorization.rs`). It keeps one `AuthorizationRef` for the app session, created at the first admin action, which is when macOS shows its dialog.
- The right `system.privilege.admin` grants a credential for 300 s, not shared (`docs/archive/DESIGN-ADMIN-DIALOG.md` section 11, "The credential clock"). The engine stops using the reference 290 s after the ask (`CREDENTIAL_TTL` in `apps/desktop/src-tauri/src/fix/admin_authorization.rs`) and frees it. The clock counts from the ask, not from the last use.
- So any admin fix more than about five minutes after the first ask opens the dialog again, and so does a batch too long to fit in what is left of the clock. This is the repeated ask the maintainer sees. The readme's earlier "once per app session" overstated what the code does; the V1 pass corrected it.

## 3. Why the password is never stored (decision, not a proposal)

- The app promises "macOS asks for your password once. I never see it." (`RESULT.password` in `apps/desktop/src/guided/copy.ts`) and "Talos Labs never sees the password." (`PASSWORD_SENTENCE`, `components/fix-copy.ts`). Storing it breaks both sentences.
- A stored administrator password is root for every purpose, not only the catalogue. Anything that can read it as the app (a compromised webview reaching a command, a bad update, a local process the person lets into the Keychain item) could do anything on the Mac. That is a worse risk than any finding the app fixes.
- The engine never passes a user name or a password item to `AuthorizationCreate` (`docs/design/SECURITY-DETAILS.md`, "Privilege path"). Feeding a stored password back would need exactly that.

Also refused:

- Raising the `timeout` of `system.privilege.admin` with `security authorizationdb write`. It changes the rule for every app on the Mac. A security app must not loosen a system-wide right.
- Setting `shared true` on the right. Same reason: other processes of the session would inherit the credential.

## 4. The proposal: a privileged helper, opt-in, that expires seven days after the approval

### 4.1 Shape

- A launchd daemon, `talos-admin-helper`, shipped inside the app bundle. Its plist sits in `Contents/Library/LaunchDaemons/` and names the binary with `BundleProgram` relative to the bundle. Fact: Apple's guide says "Install LaunchDaemon property lists in the app bundle in Contents/Library/LaunchDaemons" and "replace the Program key with the BundleProgram key and make the path relative to the bundle" ([Updating helper executables](https://developer.apple.com/documentation/servicemanagement/updating-helper-executables-from-earlier-versions-of-macos)).
- The app registers it with `SMAppService.daemon(plistName:)` and `register()`. Fact: "The property list name must correspond to a property list in the calling app's Contents/Library/LaunchDaemons directory" ([daemon(plistName:)](https://developer.apple.com/documentation/servicemanagement/smappservice/daemon(plistname:))); available from macOS 13 ([SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice)). The app needs macOS 26, so no fallback is required.
- Proposal: the daemon plist carries a `MachServices` entry for the listener's name (for example `si.taloslabs.desktop.admin-helper`), which is how launchd starts the helper on demand when the app connects; without it the XPC connection has nothing to reach.
- Proposal: write the helper in Rust, as a second binary target in `apps/desktop/src-tauri` that compiles `fix/catalog.rs` and `fix/inputs.rs` directly, like `bin/talos-fixes.rs` does today. One table, no Swift copy to keep in step. Route B's estimate assumed a Swift daemon with a contract test; the Rust target removes that test. The XPC listener goes through the C XPC API by FFI or through `objc2-foundation`'s `NSXPCListener`. Whether that needs a new crate or only a feature flag on a crate already in `Cargo.toml` is to be checked before the build.
- Proposal: the switch is off by default. Route C stays the default path and the fallback whenever the helper is off, expired or does not answer.

### 4.2 The one approval

- Fact: once approved, the daemon survives restarts: "The system bootstraps LaunchDaemons registered with this method and approved by an admin on each subsequent boot." ([register()](https://developer.apple.com/documentation/servicemanagement/smappservice/register()))
- Fact: registering a daemon does not start it. "The system won't bootstrap the LaunchDaemon until an admin approves the LaunchDaemon in System Preferences" ([register()](https://developer.apple.com/documentation/servicemanagement/smappservice/register())). Until then the status is `requiresApproval`: "the user needs to take action in System Settings before the service is eligible to run" ([requiresApproval](https://developer.apple.com/documentation/servicemanagement/smappservice/status-swift.enum/requiresapproval)).
- What the person sees (fact from Apple's guide and from `docs/archive/DESIGN-ADMIN-DIALOG.md` Route B): macOS posts "Background Items Added", and Talos Labs appears under System Settings > General > Login Items & Extensions > Allow in the Background. Turning that switch on asks for the administrator password. This is a toggle in System Settings, not a password sheet from the app. The app can open the pane with `openSystemSettingsLoginItems()` ([openSystemSettingsLoginItems()](https://developer.apple.com/documentation/servicemanagement/smappservice/opensystemsettingsloginitems())).
- The same switch can turn the helper off at any time. Fact: the status returns to `requiresApproval` "if the user revokes consent for the service to run in System Settings". The app then falls back to Route C.
- Proposal for the in-app copy (to pass the banned-word test and the 1.6 counter when built): a row in Settings, "Remember my approval for a week", with one sentence under it saying macOS will ask once in System Settings, that fixes then run without the password box, and that it switches itself off a week after you approve it. The row is offered only on a Mac with Touch ID (4.5).

### 4.3 Who may talk to the helper

- The client is the main app process, `talos-desktop`, bundle id `si.taloslabs.desktop` (`tauri.conf.json`). It already holds the fix engine and the plan store. The webview's content processes cannot connect to the helper themselves (they are signed by Apple and fail the requirement below), but they drive the client through Tauri's IPC: a compromised webview can call `fix_preview` and `fix_apply`, and the main process then passes the requirement. The requirement keeps other programs out; it does not stand in for the person. That is the job of the Touch ID check in 4.5. The `talos-ai` sidecar is not a client either: it never asks for a fix, and its identifier differs.
- Proposal: the helper's listener sets a code-signing requirement on every incoming connection: `anchor apple generic and identifier "si.taloslabs.desktop" and certificate leaf[subject.OU] = "<TEAM_ID>"`, with the real Team ID from the Developer ID certificate. Fact: `NSXPCListener.setConnectionCodeSigningRequirement(_:)` (macOS 13) does this for a listener ([setConnectionCodeSigningRequirement](https://developer.apple.com/documentation/foundation/nsxpclistener/setconnectioncodesigningrequirement(_:))); the C form is `xpc_connection_set_peer_code_signing_requirement`, introduced with macOS 12 ([Apple forums 681053](https://developer.apple.com/forums/thread/681053), [Apple forums 773573](https://developer.apple.com/forums/thread/773573)). For a connection, "If new messages don't match the requirement, the connection becomes invalidated" ([NSXPCConnection setCodeSigningRequirement](https://developer.apple.com/documentation/foundation/nsxpcconnection/setcodesigningrequirement(_:))).
- Proposal: the app side sets the mirror requirement on its own connection (identifier of the helper plus the same Team ID), so the app only ever talks to its own helper.

### 4.4 What the helper accepts

- Proposal: a closed message set, versioned: `apply { ids }`, `status`, `forget`. `ids` are catalogue rule ids, nothing else. Never a program path, an argument, a command line or a URL.
- The helper looks each id up in its own compiled-in `FIX_CATALOG`, binds it with the same code the app's `run::preview` uses, and runs each step with `posix_spawn` on the absolute `FixBin` path and the literal argv, with a cleared environment and a fixed `PATH`. `check_step` applies as it does on the Route C path.
- Phase 1 scope: an explicit, compiled-in allow-list, `HELPER_ALLOW` in `fix/catalog.rs`, pinned by a test that lists every id. It is not derived from the batchable set, which can grow for unrelated reasons. It holds only admin rows that take no choice and only turn a protection on, plus `watch.block_incoming` (it only blocks incoming connections, and an incident is when a password box hurts most).
- Never on the allow-list: every undo and put-back row (`RESTORE_CATALOG`, and the 017 undo being built), rows with a bound path or name (022 share, 024 plist, 025 login item), and every other `WATCH_CATALOG` row (two weaken a protection by design: `watch.wifi_on`, `watch.allow_incoming`).
- 019, 020 and 021 (Remote Login, Screen Sharing, Remote Management) turn protections on, but on a managed Mac they can cut a remote administrator off. They stay on the Route C dialog in phase 1, so the person who switches them off always sees macOS's own prompt.
- One request at a time; a second one gets `busy`. The reply is the shape `AdminReport` already has (per item `done`, `failed` with the step, `not_run`), so `fix/batch.rs` and `fix/run.rs` keep working through the `AdminBackend` trait: a third backend, `HelperBackend`, picked at run time by `admin::default_backend()` when the switch is on and the helper answers `status`.

### 4.5 Every action is still behind the person's tap

- Unchanged: the webview names a rule; Rust builds the plan (`fix_preview`); the person taps; Rust runs the stored plan (`fix_apply`). Only then does the app send `apply` to the helper. The helper starts nothing on its own: no timer, no watch trigger.
- What is lost: the macOS dialog as the second brake. With the helper on, the in-app tap is the only confirmation for phase 1 rows. This is why Route B was refused on 2026-10-18 (`docs/archive/DESIGN-ADMIN-DIALOG.md` section 4, Route B verdict). the maintainer's request reopens it. What limits the damage: the switch is opt-in; Touch ID before every `apply`; the allow-list holds only rows that turn protections on; the week expires; and the person can switch it off in System Settings.
- Required, not optional: before each `apply` the Rust process evaluates a biometrics-only `LAContext` policy with a fixed reason string per plan (for example "turn on 3 protections"). macOS draws it; a compromised webview cannot draw it or answer it, so it replaces the dialog as the brake that `docs/archive/DESIGN-ADMIN-DIALOG.md` section 10 asked for. It is a touch, not a typed password. The switch is offered only on Macs with Touch ID; elsewhere Route C stays the only path.

### 4.6 The week

- Fact: a daemon cannot remove its own registration. `unregister()` is an app-side call ([unregister](https://developer.apple.com/documentation/servicemanagement/smappservice/unregister(completionhandler:))), so the expiry has two halves.
- Helper half (proposal): at its first start after the approval the helper writes the approval time to a root-owned file, `/Library/Application Support/Talos Labs/admin-helper.json`, mode 0600, and never moves it. A request more than seven days after the approval is refused with `expired` and runs nothing, however often it was used: a sliding week would let a standing root daemon live forever on an active Mac. The V1 brief asked for removal "after seven days without use"; the review replaced it with this fixed week, which is also closer to the maintainer's words ("save the password for a week"). A wall clock earlier than the stored time is treated as expired, so moving the clock back cannot stretch the week.
- App half (proposal): at every launch and before every send the app asks `status`. On `expired` it calls `unregister()`, falls back to Route C and says once in Settings that the approval ran out. The Settings switch off calls `unregister()` at once.
- If the app is not opened, the registration stays, but the helper refuses everything after the week. That is the reason the refusal lives in the helper.
- Uninstall: the Settings removal row (built for V1 without a helper, so it calls nothing today) must call `unregister()` first once the helper exists, before it tells the person to delete the app. If the app is deleted without that, the `BundleProgram` is gone and launchd cannot start the helper. Whether Background Task Management also drops the Login Items entry on its own, I did not verify; it is on the signed-build list below.

### 4.7 Audit path

- Proposal: the app writes one journal line per helper `apply` with the rule ids, the result words and `via: "helper"` (the dialog path gets `via: "dialog"`), through the existing journal store. The helper logs the same ids and results to the unified log under its own subsystem, never a path or an argument. The `status` reply carries the approval time and the expiry, which Settings shows beside the switch.

## 5. What changes in docs/design/SECURITY-DETAILS.md (when built)

- A new boundary after Boundary 4, "The admin helper": the client requirement, the message set, the phase 1 allow-list, the expiry and its two halves, the audit path.
- Lines that become false while the switch is on: "What can never happen", the bullet starting "The app cannot run as root, cannot start a privileged helper"; "What the app never does", the bullet starting "Run as root, prompt for `sudo`, or draw its own password field". Both get the condition "unless the person turned on Remember my approval".
- "Known limits" gains: a standing root daemon while the switch is on; the Login Items switch in System Settings that turns it off; a phase 1 fix runs after a Touch ID touch, with no macOS password dialog, for seven days after the approval.
- "Data at rest" gains the helper's state file.
- `docs/archive/DESIGN-ADMIN-DIALOG.md` section 4 records the reopening of Route B and links here.

## 6. What only a signed, notarised build can test

- Registration at all. `docs/archive/DESIGN-ADMIN-DIALOG.md` Route B records that `ServiceManagementMutationAdmission` refuses ad-hoc signed daemons, so nothing in sections 4.1 to 4.3 can run on `pnpm desktop` or the unsigned bundle. Forum reports show an unsigned or mismatched daemon appearing as "Item from unidentified developer" ([Apple forums 757463](https://developer.apple.com/forums/thread/757463), [Apple forums 756846](https://developer.apple.com/forums/thread/756846)).
- The code-signing requirement with the real Team ID, on both sides.
- The Background Items notification, the System Settings switch and its password ask, revoking consent and `requiresApproval` coming back ([Apple forums 721919](https://developer.apple.com/forums/thread/721919)).
- An app update replacing the helper binary: whether the approval survives or macOS asks again.
- Deleting the app without `unregister()`: what stays in Login Items.
- The release workflow must sign the helper with the app's identity and hardened runtime, as it does for `talos-ai`.
- Bundle replacement. A drag-installed bundle in /Applications is usually writable by the person. Test that launchd refuses to start a replaced `BundleProgram`, or that App Management blocks the write. If either fails, any user-level malware gets root through the helper, which is worse than every finding the app fixes, and the helper must not ship.
- A release check that the shipped entitlements of the app and the helper carry no `get-task-allow` and no `disable-library-validation`: the XPC requirement is only as strong as the hardened runtime against injection into the client.

What can be tested on the current build, as `cargo test`: `HELPER_ALLOW` against its pinned list, the binding of each allowed id, the message parser refusing anything but the closed set, the seven-day rule with an injected clock (including a clock moved back), and `HelperBackend` against a fake transport.

## 7. Size

About 8 to 12 working days solo, after the Developer ID certificate exists. Rough split: the helper binary and its XPC listener, 3 days; the app-side client and `HelperBackend`, 2; register, approval, expiry and the Settings row, 2; tests, 1 to 2; Background Task Management debugging on a clean virtual machine and the signed release pipeline, 2 to 3. `docs/archive/DESIGN-ADMIN-DIALOG.md` estimated about ten days for the Swift form of Route B.

## 8. Decisions for the maintainer

1. After step 0's measurement: build the helper, or reorder the walk inside the first five minutes and keep Route C alone.
2. If built: accept that, while the switch is on, an allowed fix runs after the in-app tap and a Touch ID touch, with no macOS password dialog, for seven days from the approval.
3. The allow-list as section 4.4 sets it (019, 020 and 021 stay on the dialog; `watch.block_incoming` is on the list).

Settled by the review, not open: Touch ID is required and the switch exists only on Touch ID Macs; the week counts from the approval and never slides.

## 9. Sources

Apple: [SMAppService](https://developer.apple.com/documentation/servicemanagement/smappservice); [daemon(plistName:)](https://developer.apple.com/documentation/servicemanagement/smappservice/daemon(plistname:)); [register()](https://developer.apple.com/documentation/servicemanagement/smappservice/register()); [unregister(completionHandler:)](https://developer.apple.com/documentation/servicemanagement/smappservice/unregister(completionhandler:)); [Status.requiresApproval](https://developer.apple.com/documentation/servicemanagement/smappservice/status-swift.enum/requiresapproval); [openSystemSettingsLoginItems()](https://developer.apple.com/documentation/servicemanagement/smappservice/opensystemsettingsloginitems()); [Updating helper executables from earlier versions of macOS](https://developer.apple.com/documentation/servicemanagement/updating-helper-executables-from-earlier-versions-of-macos); [NSXPCConnection setCodeSigningRequirement(_:)](https://developer.apple.com/documentation/foundation/nsxpcconnection/setcodesigningrequirement(_:)); [NSXPCListener setConnectionCodeSigningRequirement(_:)](https://developer.apple.com/documentation/foundation/nsxpclistener/setconnectioncodesigningrequirement(_:)). Apple Developer Forums threads [681053](https://developer.apple.com/forums/thread/681053), [773573](https://developer.apple.com/forums/thread/773573), [721919](https://developer.apple.com/forums/thread/721919), [756846](https://developer.apple.com/forums/thread/756846), [757463](https://developer.apple.com/forums/thread/757463). All read on 2026-10-19; the Apple quotes were re-checked the same evening against Apple's documentation data (`developer.apple.com/tutorials/data/documentation/...json`), since the HTML pages render client-side.

Repository: `apps/desktop/src-tauri/src/fix/admin_authorization.rs`, `fix/admin.rs`, `fix/catalog.rs`, `apps/desktop/src-tauri/tauri.conf.json`, `docs/archive/DESIGN-ADMIN-DIALOG.md` (sections 4 and 11), `docs/design/SECURITY-DETAILS.md` (Boundary 4, "What can never happen", "Known limits"), `apps/desktop/src/guided/copy.ts`, `apps/desktop/src/components/fix-copy.ts`.
