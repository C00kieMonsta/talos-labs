# TL-MAC-017 as an in-app fix: the password minimum

> Historical reference. This document records an earlier design or validation run. It is not the current setup or release policy. Start with the [documentation index](../README.md).

Superseded on 2026-10-21 by `docs/design/DESIGN-V1-NO-ADMIN.md`: in V1, 017 is a by-hand fix (`manual`), and the policy writer (`fix/account_policy.rs`) and its Undo (`REVERT_CATALOG`, `PolicyUndo.tsx`) were removed. This document is kept as the record of the design.

Design only, 2026-10-19. No code was changed. the maintainer asked for TL-MAC-017 (the global password rule: minimum length) to become a fix the app applies. `docs/archive/DESIGN-ITERATION-5.md` (decision "Two catalogue rows this iteration", section 8 "Phase 2") left it manual and sketched the conditions. This document replaces that sketch. Where it departs from the sketch, it says so and why.

## Decisions

1. The policy bytes never touch disk. Rust writes them into the socket that `AuthorizationExecuteWithPrivileges` returns, and `pwpolicy` reads them as `/dev/stdin`. Apple's header says that socket is the tool's stdin and stdout.
2. pwpolicy sizes its read with `stat` before it reads. If it gets there before the app's write lands, it reads nothing or a prefix. No prefix of the XML document parses (checked with CoreFoundation on this Mac), so a lost race changes nothing and the fix reports a failure.
3. The minimum is 15 characters, length only. The rule passes at 15 (`CIS_MIN_PASSWORD_LENGTH`). 12 would leave the check open. Letter and number rules are not read by the check, so they are not added.
4. The app adds one entry, `com.taloslabs.minimumlength`, at the front of `policyCategoryPasswordContent`. It keeps every other entry it read, including Apple's default and any lockout, history or expiry rule. The entry is built in code, and its only variable is a `u8`.
5. A capture outside the known shape is refused with `precondition_changed`. So is a Mac enrolled in MDM. The policy is read again at apply. If it differs from the one read at preview, the plan is refused before the dialog.
6. The plan holds the exact bytes and their sha256. Developer mode shows the bytes. After the write, Rust reads the rules back and compares them with what it sent.
7. The undo removes the app's one entry from the policy as it is at that moment. It does not restore a stored copy, so nothing is kept after the five-minute plan, and a rule someone added later survives.
8. 017 is never a guided step, never in a batch and never in a chat recipe. It stays `review`, info severity, 0 points, and in `LEFT_ALONE`. The button sits on the 017 detail page for anyone who opens it.
9. The write goes to the local node only (`-n /Local/Default`). The `admin-osascript` fallback refuses 017.
10. The O_EXCL 0700 folder is kept as a fallback. It is used only if the stdin route fails the real-Mac checks in section 9. It leaves a same-user swap window of a few milliseconds.

## 0. What was checked on this Mac, and what was not

Checked on this Mac (macOS 27.0.1, build 26A434), all as the current user, with nothing changed:

- `pwpolicy -getaccountpolicies` ran without a password. Its output is byte-identical to `apps/desktop/src-tauri/tests/fixtures/pwpolicy.txt` (sha256 `c0240a62…c8a6`). The preamble line "Getting global account policies" is on stdout. The only entry is `com.apple.defaultpasswordpolicy`, content `policyAttributePassword matches '^$|.{4,}+'`.
- `pwpolicy -n /Local/Default -getaccountpolicies` gives the same bytes. The whole run takes about 6 ms.
- `profiles status -type enrollment` reads "MDM enrollment: No".
- `man pwpolicy`: `-setaccountpolicies` "Sets (replaces) the account policies ... Takes one argument: the name of the file containing the policies." The man page names three categories: `policyCategoryAuthentication`, `policyCategoryPasswordChange`, `policyCategoryPasswordContent`.
- The SDK header `Security.framework/Headers/Authorization.h`, lines 418 to 421, says this about `communicationsPipe`: "Assigned a UNIX stdio FILE pointer for a bidirectional pipe to communicate with the tool. The tool will have this pipe as its standard I/O channels (stdin/stdout)."
- The code agrees. `SecurityLauncher::launch` in `apps/desktop/src-tauri/src/fix/admin_authorization.rs` calls `shutdown(fd, SHUT_WR)` on the descriptor right after the launch. That only means something because the descriptor is the tool's stdin as well. security-framework 3.7.0 (`execute_with_privileges_internal`) wraps `fileno(pipe)` of that `FILE*` in a `File`. `docs/archive/DESIGN-ADMIN-DIALOG.md` "As built" already says "The pipe carries the tool's stdin and stdout; fd 2 is inherited from the app."
- A disassembly of `/usr/bin/pwpolicy` (DSTools-191, `otool -tV`) shows how it reads a policy file. It calls `stat(path)`, `open(path, O_RDONLY)` (plain open, which follows links), `malloc(st_size)`, `read` in a loop until 0 or `st_size` bytes, then `CFDataCreate` and `CFPropertyListCreateWithData`. A zero-byte read and a parse error each jump to an error branch before `ODNodeSetAccountPolicies`. Root skips the authenticator: `geteuid() == 0` with no `-a`. With no `-n`, the node is `/Search`.
- At user level, with a socketpair as fd 0 (a small C reader that copies pwpolicy's read, driven from Python): `stat("/dev/stdin")` reports `S_IFSOCK`, `st_size` equals the bytes buffered at that moment, and the read returns exactly those bytes. The default buffer is 8192 bytes (`net.local.stream.sendspace` and `recvspace`), so a reader saw 8192 of 20 000 bytes. With `SO_SNDBUF` set to 65 536 on the writer's end, all 60 000 bytes were buffered and read. When the reader stat'd before the write, it saw 0 bytes and the late write got `EPIPE`.
- CoreFoundation's `CFPropertyListCreateWithData` was run on every proper prefix of a 6 485-byte merged XML policy (the stock policy plus the entry in section 2.2). Only the prefix that lacks the final newline parses, and that is the whole document. A binary plist of the same policy has 8 prefixes that parse, as OpenStep strings ("b", "bp", ...). So the document goes as XML.

Not verified, because each needs root or a real fix run:

- That macOS 27's `security_authtrampoline` still hands the socket to the tool as fd 0. Only Apple's header says so. The trampoline binary is mode 4511 and cannot be read. My memory of Apple's open-source `trampolineClient.cpp` matches the header: a `socketpair`, `dup2` onto fd 0, and the call returns after the tool's exec. I did not re-read it.
- That root `pwpolicy` accepts `/dev/stdin` and sets the policy from it.
- How often the app's write lands before pwpolicy's `stat` in practice.
- pwpolicy's exit codes on its error branches.
- That `ODNodeSetAccountPolicies` keeps array order.
- That passwords already in use keep working after the change.
- What a profile-set rule looks like in `-getaccountpolicies`.

Section 9 lists the commands that settle each one.

## 1. Where the policy bytes come from

### 1.1 The route: the launch's own socket and `/dev/stdin`

The step is `/usr/bin/pwpolicy -n /Local/Default -setaccountpolicies /dev/stdin`. The bytes live in the plan in Rust memory and go from there to the root tool. No file is created.

The sequence on the session thread (`work` in `admin_authorization.rs`, one step):

1. The dialog is already answered and the credential clock has room for one step. Both are checked today.
2. `spawn_tracked` lists this process's children. Then it calls `execute_with_privileges_piped` (today's code).
3. Still inside the `spawn_tracked` closure, before the second child listing, and as soon as the call returns:
   - `setsockopt(fd, SOL_SOCKET, SO_SNDBUF, 65536)`.
   - `setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, 1)`.
   - Set `O_NONBLOCK`, then write the plan's bytes with `poll(POLLOUT)` and a 2 s budget. The result is a `fed: bool` on `Launched`.
   The write goes first because the tool is already starting. `AuthorizationExecuteWithPrivileges` returns when the trampoline's notify pipe closes, and that happens at the tool's exec.
4. `shutdown(fd, SHUT_WR)`, as today.
5. Read to EOF within 15 s, reap the trampoline pid, and apply the exit rules (today's code).
6. The step is `Done` only if `fed` is true and the exit is 0. Otherwise it is `Failed(Some(0), exit)`.

Decisions in that sequence, with reasons:

- **The document has a size cap.** It is at most 32 KiB. The capture is at most 64 KiB, or the preview refuses. The cap keeps the whole document inside the 64 KiB send buffer, so one write puts every byte in the tool's receive buffer before it can `stat`. The stock merge is about 6.5 KB.
- **`SO_SNDBUF` is set explicitly.** At the default 8192, a document over 8 KiB could be read short with no error. A document cut that way would not parse (see section 0), but the fix would fail every time.
- **The write is non-blocking and has a 2 s budget.** A blocked `write` on the session thread would hold the one admin worker.
- **`SO_NOSIGPIPE` is set.** A late write must come back as `EPIPE`, not as a signal. Rust already ignores `SIGPIPE`. This covers it for this socket either way.
- **There is a residual race, and it fails closed.** pwpolicy takes `st_size` at its `stat` and reads that many bytes. If its `stat` comes before the write, it reads 0 bytes ("Failed to read policies") or a prefix ("Unable to get policies from file"). No proper prefix of an XML document parses, so `ODNodeSetAccountPolicies` is never called. The Mac keeps its rules, and the fix reports `command_failed` with step 0. The margin is wide but not guaranteed. Before its `stat`, pwpolicy loads CoreFoundation and OpenDirectory and opens the node, which is one XPC round trip to `opendirectoryd`. The app's write is one syscall a few microseconds after the call returns. Section 9 measures it.
- **No other process can write into that socket.** Only the app and the root tool hold it. A same-user program cannot reach it without debugging the app.
- **The osascript fallback refuses 017.** `do shell script` gives the tool no stdin the app can feed. Feeding it would need the document in the shell line or in a file. Under `admin-osascript`, the backend returns `command_failed` with every item `not_run` when any step carries bytes. Nothing runs.

### 1.2 Fallback, only if 1.1 fails on a real Mac: a fresh 0700 folder

This route is used only if section 9 shows that the tool does not get the socket as stdin, or that root pwpolicy refuses `/dev/stdin`. It replaces only how the bytes reach the tool. Everything else in this document stays.

The sequence runs on the session thread, after the dialog is answered, immediately before the launch of that step:

1. `base = confstr(_CS_DARWIN_USER_TEMP_DIR)`, then `realpath`. This is the per-user `/var/folders/.../T/`. `lstat` it: a directory, owned by `getuid()`, `mode & 0o077 == 0`. `confstr` is used and not `$TMPDIR`, because the environment is inherited.
2. `basefd = open(base, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)`.
3. `name = "talos-017-" + 32 hex characters` from the OS random source. `mkdirat(basefd, name, 0o700)`. `mkdir` is atomic and refuses an existing name (`EEXIST`). That is the O_EXCL of a directory. On `EEXIST`, the step fails and nothing runs.
4. `dirfd = openat(basefd, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)`, then `fstat(dirfd)`: a directory, uid `getuid()`, `mode & 0o7777 == 0o700`.
5. Build the guard now: `PolicyDir { basefd, name, dirfd }`. Its `Drop` runs `unlinkat(dirfd, "policy.plist", 0)`, `unlinkat(basefd, name, AT_REMOVEDIR)`, then closes both descriptors. It ignores `ENOENT`. It runs on success, failure, cancel, timeout, the session thread's deadline and a panic unwind.
6. `fd = openat(dirfd, "policy.plist", O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)`. Write all the bytes, check `fstat(fd).st_size` against the length, then close.
7. No `fsync`. This departs from the iteration-5 sketch. The reader shares the page cache, so `fsync` changes nothing it sees. Without it, a file unlinked within seconds may never reach the disk. A crash leaves at most one 0700 folder. At launch, the app sweeps `talos-017-*` folders in that base.
8. Launch `-n /Local/Default -setaccountpolicies <base>/<name>/policy.plist`. The path is a new bound slot, `Arg::PolicyFile`. A test pins it to `^/private/var/folders/[A-Za-z0-9_+/-]+/T/talos-017-[0-9a-f]{32}/policy\.plist$`.
9. Read to EOF and reap. The guard drops at the end of the step.

The residual race, in plain words: between step 6 and pwpolicy opening the file, a few milliseconds later, any program running as the same person can rename the folder away and put its own file or a link at that path. pwpolicy runs as root and follows links, so it would read that program's file. Malware already running as the person, watching for the folder, could then set this Mac's sign-in rules. For example, it could lock every account or drop the lockout. That is a step from the person's own rights to an administrator's. Other accounts cannot use the window, because the base folder is 0700. The stdin route has no such window, which is why it is the choice.

### 1.3 Considered and refused

- **`pwpolicy -setglobalpolicy "minChars=15"`** would need no bytes at all. The man page marks it DEPRECATED and its strings say "Use setaccountpolicies with no user." How it merges with account policies on macOS 27 is unknown. It would probably keep Apple's `.{4,}` entry ahead of the new one. It cannot undo exactly.
- **Passing an inherited pipe as `/dev/fd/N`** would remove the race. The bytes would be buffered before the fork, and a user-level test shows a pipe's `st_size` is right. But it depends on the trampoline keeping descriptors open, which is not documented. It would also leak the read end to any child another thread forks at that moment.
- **Writing the file at preview**, which the old osascript design implied, gives a five-minute swap window. `docs/archive/DESIGN-ITERATION-5.md` already refused it.
- **A binary plist payload** has prefixes that parse (section 0), so it is not used.

## 2. The policy content

### 2.1 The minimum: 15 characters, length only

`TL_MAC_017.evaluate` (`packages/core/src/rules/macos/tl-mac-017.ts:46-55`) passes when `minLength >= CIS_MIN_PASSWORD_LENGTH`, and that constant is 15. The collector takes `minLength` from a `.{N,}` match in a `policyCategoryPasswordContent` entry (`password_policy.rs`, `MIN_LENGTH_RE`). The smallest policy that makes the rule pass is one length entry of 15.

- 12 is refused. The collector would read 12, the rule would stay `review`, and the fix would not fix the check.
- No letter or number rule (CIS 5.2.3 to 5.2.6). The collector does not read them, so the recheck could not confirm them. NIST SP 800-63B advises against composition rules. Each one adds friction at the next password change.
- No change to lockout (`maxFailedAttempts`). The rule does not read it. A lockout the Mac already has is kept as it is.

### 2.2 The entry: only a number varies

New file: `apps/desktop/src-tauri/src/fix/account_policy.rs`. The entry is built as a typed plist value, not from text. The function takes a `u8`, so no string can reach it.

```rust
pub const MIN_LENGTH: u8 = 15;
pub const IDENTIFIER: &str = "com.taloslabs.minimumlength";

/// The one entry Talos Labs adds; its only variable is the number.
pub fn entry(min: u8) -> plist::Value {
    let mut parameters = plist::Dictionary::new();
    parameters.insert("minimumLength".into(), plist::Value::Integer(u64::from(min).into()));
    let mut description = plist::Dictionary::new();
    description.insert("en".into(), format!("Enter a password that is {min} characters or more.").into());
    let mut entry = plist::Dictionary::new();
    entry.insert("policyContent".into(), format!("policyAttributePassword matches '.{{{min},}}+'").into());
    entry.insert("policyContentDescription".into(), plist::Value::Dictionary(description));
    entry.insert("policyIdentifier".into(), IDENTIFIER.into());
    entry.insert("policyParameters".into(), plist::Value::Dictionary(parameters));
    plist::Value::Dictionary(entry)
}
```

- The content copies Apple's own form (`'.{4,}+'` in the stock entry, `'.{3,}+'` in the man page). It drops the `^$|` alternative, so a blank password no longer passes. The collector's `MIN_LENGTH_RE` finds `.{15,` in it.
- `policyContentDescription` carries English only. macOS shows it when a new password is refused. What it shows on a Mac set to another language is on the list in section 9.
- The policy content is an `NSPredicate` that `opendirectoryd` evaluates as root. The app never sends a predicate it did not write itself (this entry) or read from the Mac (the kept entries). The webview sends no policy text.

### 2.3 The capture and the known shape

The capture is `privileged::read_user(["/usr/bin/pwpolicy", "-n", "/Local/Default", "-getaccountpolicies"])`: user level, no shell, a clean environment, 30 s. It runs at preview, again at apply, and once after the write. `-n /Local/Default` is used so the merge reads the same node it writes. The collector keeps reading the search node. On an unbound Mac the two match (section 0).

Each item below refuses with `precondition_changed`, and nothing runs:

1. pwpolicy exits non-zero, or stdout is over 64 KiB.
2. The first stdout line is not exactly `Getting global account policies`.
3. After that line comes anything but one XML plist. A stdout of only that line reads as "no rules" (an empty dictionary). What pwpolicy prints when no rules exist is not verified (section 9). Any other text refuses.
4. The root is not a dictionary. A key is outside the three categories the man page names. A category is not an array, or holds more than 32 entries.
5. An entry is not a dictionary. An entry has a key outside `policyContent`, `policyContentDescription`, `policyIdentifier`, `policyParameters`. `policyIdentifier` or `policyContent` is missing or not a string. An identifier is over 128 bytes or holds a control character. `policyParameters` holds anything but strings, integers, reals, booleans or dates. `policyContentDescription` holds anything but strings.
6. A `<data>` or `<uid>` value appears anywhere.
7. An identifier starts with `ProfilePayload` or contains `mobiledevice`. These are guesses at how a profile-set rule is named, recorded so section 9 can correct them. The MDM check below is the main guard.
8. `profiles status -type enrollment` (the collectors' `exec::Bin::Profiles`, read with the watch's own `parse_mdm_enrolled`) says enrolled, or cannot be read. On an enrolled Mac, the organisation owns the password rules. A local minimum can also break a password synced from an identity provider.
9. To add: `IDENTIFIER` is already present. To undo: `IDENTIFIER` is absent, present twice, present outside `policyCategoryPasswordContent`, or not equal to `entry(n)` for any `n`, which means someone edited it.
10. The merged document is over 32 KiB.

Reason for refusing rather than merging around the unknown: every shape the merge writes back is one a test covers. An unknown shape means a managed Mac or a newer macOS. The person is told to leave it to whoever set it (section 6, strings).

### 2.4 The merge

- **Add.** Take the capture as parsed. Insert `entry(MIN_LENGTH)` at index 0 of `policyCategoryPasswordContent`, creating the array when it is absent. Change nothing else. Apple's `com.apple.defaultpasswordpolicy` stays. Every entry in a category must pass, so `'^$|.{4,}+'` together with `'.{15,}+'` means 15 or more. Keeping it lets the undo return the Mac's set exactly.
- **Undo.** Remove the one entry whose identifier is `IDENTIFIER`. If the array is then empty, remove the key. A capture with an empty `policyCategoryPasswordContent` array and one with none look the same after an undo. That case is not expected on a real Mac.
- **Serialise.** `plist::Value::to_writer_xml` writes the bytes. The same capture gives the same bytes, because `plist::Dictionary` keeps parse order and CoreFoundation writes keys sorted. A test pins this.

This departs from the iteration-5 sketch, which said "refuse when a category outside the stock set exists". The stock set has only `policyCategoryPasswordContent`. A Mac with a CIS lockout (the collector's own test fixture, `password_policy.rs:85-110`) would then be refused, which is the opposite of keeping the lockout. Here the known set is the three documented categories.

### 2.5 Two collector changes

Both are in `apps/desktop/src-tauri/src/collect/macos/password_policy.rs`.

- `min_length` becomes the largest `.{N,}` across all `policyCategoryPasswordContent` entries, not the first. Every entry must pass, so the largest is the real minimum. The check then does not depend on `opendirectoryd` keeping the array in order, which is unverified. On today's fixtures this changes nothing. On a Mac with two length entries it gives the right number where the first match could be the smaller one.
- New `set_by_app: bool`: an entry in that category has `policyIdentifier == "com.taloslabs.minimumlength"`. A test pins the collector's constant to `fix::account_policy::IDENTIFIER`. In TypeScript, `PasswordPolicy.setByApp: boolean` is required, as with the 034 field. The rule emits `ev.bool("setByApp", "Minimum set by Talos Labs", data.setByApp)`, and `evidenceKeys` gains `setByApp`.

## 3. Preview: the sheet and the binding

### 3.1 What the sheet shows

The sheet is the existing `FixSheet` "Confirm" layout, `apps/desktop/src/components/FixSheet.tsx`. The numbers come from the plan, not from the catalogue text. What the sheet says is what Rust built.

- Title: "Make new passwords 15 or longer?"
- Line 1, existing: "Talos Labs will run one command on this Mac. macOS may ask for your password."
- Note (`confirmNote`): "Every account on this Mac gets the new minimum at its next password change. Passwords in use now keep working."
- Numbers, a muted line from `plan.policy`: "New passwords: 15 characters or more. Now: 4 or more." When the capture has no length entry, the second sentence reads "Now: no minimum."
- Kept, a muted line shown when `plan.policy.kept > 0`. `kept` counts entries other than Apple's default and the app's own. The line: "The other password rules on this Mac stay as they are."
- "What will run": the plan line `/usr/bin/pwpolicy -n /Local/Default -setaccountpolicies /dev/stdin`. Under it: "On its input, sha256 <64 hex>:" and the document in a `CodeBlock` with `copy={false}`. The disclosure starts open under Developer mode with "show plan", as today.
- Footer, existing: "Side effects: may change how you work. Reversible: yes. Undo it on this check's page." Then `AFTERWARDS_SENTENCE`.
- Primary button: "Set it to 15…"

`plan.policy.text` is machine text: Apple's descriptions plus identifiers whoever set the rules chose. It is shown in the webview only. It is never stored and never sent to a model. Its field names join the list `remote.test.ts` asserts never appear in a request body, as with `WatchDetails`.

### 3.2 What was shown is what runs

- **At preview**, `bind` with `(Choice::AccountPolicy, FixChoice::None)` does the following. It runs the capture. It applies the refusals in 2.3. It parses the capture and reserialises it as `previous`. It builds `payload` (section 2.4). It stores `Bound.account_policy = Some(PolicyInput { direction, payload: Arc<[u8]>, payload_sha256, previous_sha256, min_length, current_min_length, kept })`. `previous_sha256` is over the reserialised capture, so a change in pwpolicy's preamble or whitespace does not refuse a plan by mistake. The wire `FixPlan` gains `policy: { direction: "add" | "remove", minLength, currentMinLength, kept, sha256, text } | null`. It is null on every other row.
- **At apply**, before the dialog, a new `Precondition::PolicyUnchanged` runs the capture again. The check now receives the plan's `Bound`. If the sha256 of the reserialised capture differs from `previous_sha256`, the plan is refused with `precondition_changed` and the backend is never called. Reason: `-setaccountpolicies` replaces the whole set, so a rule added between preview and apply would be lost. The sha256 of `payload` is also compared with `payload_sha256`, as a self-check against a code path changing the plan.
- **The step** takes its stdin bytes only from `Bound.account_policy`. `AdminItem::from_plan` sets `AdminStep.stdin` only for a step whose catalogue `stdin` is `Stdin::AccountPolicy`.
- **After `Done`**, Rust reads the rules back. Each category must hold exactly the entries sent, compared as plist values, with order ignored. An extra, missing or changed entry is `command_failed` with step 0. This is a failure verdict on Rust's own read. A success verdict still needs the frontend's recheck of `passwordPolicy`, as for every fix.
- **The window left open**: between the apply-time capture and the root write, which comes after the dialog and at most 120 s later, an administrator could change the rules. That change would be lost. Re-reading after the dialog would need a user-level read inside the admin worker. It is not worth that for this window. The window is listed under Known limits.

## 4. Reversal

The undo removes the app's one entry from the rules as they are when the undo is previewed. It goes through the same capture, the same refusals, the same plan binding and the same launch, with `direction: "remove"`.

Why not restore the captured previous, as the sketch said:

- The plan lives five minutes in memory and is never written to disk. A stored copy for a later undo would be new data at rest.
- Restoring a stale copy would wipe any rule added since, for example a lockout an administrator set later. That is the same replace-the-whole-set hazard this design exists to avoid.
- The add changes nothing but one prepended entry. So removing that entry gives back exactly the rules that were there whenever nothing else changed. A test pins `undo(add(x)) == x` for every capture fixture.

Where it lives:

- A second static, `REVERT_CATALOG` in `fix/catalog.rs`, holds one row. Its `rule` field is `"TL-MAC-017"`, so `Table::Fix.holds`, `take_single` and the journal's `fix_id` accept it unchanged. Its `choice` is `Choice::AccountPolicyRevert`. It is reached only by `fix_preview("TL-MAC-017", { kind: "revert" })`.
- `FixChoice::Revert` is a new wire variant. `run::preview` looks up `revert_spec_for(rule)` for it, and `spec_for` for every other choice. `fix_preview_batch` never builds it, because batches pass `FixChoice::None`. `watch_action_preview` refuses it through `bind`'s fallthrough with `invalid_choice`.
- The 017 detail page (`screens/FindingDetail.tsx`) shows a secondary button "Take it off…" while the evidence has `setByApp: true`. It works after a relaunch because the collector reports the entry. Its sheet: title "Take the minimum off again?". Note "Only the minimum Talos Labs set goes. Everything else on this Mac stays as it is." The same numbers line and "What will run" as section 3.1. Done "Done. The minimum is gone."
- The prompt: "Talos Labs wants to remove the password minimum it set."
- The reversible line on the undo sheet: "Set the minimum again on this check's page."

## 5. The guided side

Decision: 017 does not become a guided step. It stays in `LEFT_ALONE` (`packages/core/src/guided/plan.ts:14`). The in-app button is offered on the 017 detail page to everyone who opens it. Nothing proposes it.

- Guided steps come only from rules with status `fail` (`failing` in `plan.ts`). 017 returns `review` (`tl-mac-017.ts:54`). It lands in `worthALook` whether or not it is in `LEFT_ALONE`. `docs/archive/DESIGN-V03.md:18` already says every `review` finding is never a step. The `LEFT_ALONE` entry costs nothing and keeps it out of the steps if its status is ever changed to `fail`.
- It is never batchable. `batchable(spec)` requires `Choice::None | Choice::AllSshKeys`, and 017 is `Choice::AccountPolicy`. The TypeScript formula in `fix-catalog.ts` agrees through `choice: "account_policy"`. So the chat's `allowed.batch` and `allowed.fix`, which come from plan steps, never hold 017, and a model recipe cannot name it.
- Should a non-technical person be offered it at all? Yes, but only where they go to look. The change cannot touch a password in use (to be confirmed in section 9). It is undone with one tap, and the sheet says the consequence in one line. But it changes what every account on the Mac may choose later, which is a household decision with no single right answer. The benchmark's 15 is a work-Mac norm. The score does not move (info, 0 points). So the app never pushes it: no step, no chip, no recipe, nothing pre-ticked.
- No `profile.technical` gate. The detail page is reached by choice and the sheet is explicit. Hiding a reversible button from a person who opened the check would only send them to the manual route.

## 6. Catalogue row, recheck, prompt and strings

### Rust, `apps/desktop/src-tauri/src/fix/catalog.rs`

- `FixBin::Pwpolicy => "/usr/bin/pwpolicy"`. `FixBin::ALL` grows to 10, so `check_step` accepts it.
- `Step` gains `stdin: Stdin`, with `enum Stdin { None, AccountPolicy }`. `admin()` and `user()` set `Stdin::None`.
- `Choice` gains `AccountPolicy` ("No webview choice: Rust reads the rules and binds the bytes itself (017)") and `AccountPolicyRevert`.

```rust
const PASSWORD: &[SectionKey] = &[SectionKey::PasswordPolicy];

/// 017: the document goes on the tool's stdin from the plan; no file is written.
const SET_ACCOUNT_POLICIES: &[Step] = &[Step {
    stdin: Stdin::AccountPolicy,
    ..admin(
        FixBin::Pwpolicy,
        &[
            Arg::Lit("-n"),
            Arg::Lit("/Local/Default"),
            Arg::Lit("-setaccountpolicies"),
            Arg::Lit("/dev/stdin"),
        ],
    )
}];

// FIX_CATALOG, after TL-MAC-016:
FixSpec {
    choice: Choice::AccountPolicy,
    ..plain(
        "TL-MAC-017",
        SET_ACCOUNT_POLICIES,
        Reversible::InApp("Undo it on this check's page."),
        PASSWORD,
        "passwordPolicy.minLength >= 15 && passwordPolicy.setByApp == true",
    )
},

/// The 017 undo, reached only by FixChoice::Revert.
pub static REVERT_CATALOG: &[FixSpec] = &[FixSpec {
    choice: Choice::AccountPolicyRevert,
    ..plain(
        "TL-MAC-017",
        SET_ACCOUNT_POLICIES,
        Reversible::InApp("Set the minimum again on this check's page."),
        PASSWORD,
        "passwordPolicy.setByApp == false",
    )
}];
```

- Every argument is a literal and passes `LITERAL` (`^[A-Za-z0-9._/:=+-]+$`). There is no bound argv slot. The one bound value is the stdin document.
- Recheck: `passwordPolicy`.
- `prompt_for`: `"TL-MAC-017"` becomes "Talos Labs wants to require long passwords on this Mac." The revert row gets "Talos Labs wants to remove the password minimum it set." `prompt_for` matches on `spec.rule`, and both rows carry `"TL-MAC-017"`, so it takes the spec's `choice` into account. The prompt shows only on the session's first ask, and only when macOS trusts the client's signature (`DESIGN-ADMIN-DIALOG.md` section 11).

### TypeScript, `packages/core`

- `FixApplyChoice` (`src/domain/finding.ts:106`) gains `"account_policy"`.
- `FixChoice` in `src/ports/fix-port.ts` gains `{ kind: "revert" }`. `FixPlan` gains `policy`, as in section 3.2.
- `tl-mac-017.ts`:
  - `apply`: `{ kind: "in_app", choice: "account_policy", passphrase: false, needsPassword: true, recheck: ["passwordPolicy"], confirmTitle, confirmVerb, confirmNote, reversible }`.
  - `fix.summary`: "Require 15 or more characters for new passwords." (48 characters, 1.57 syllables per word.)
  - `fix.steps`, the manual route: "Choose a login password or passphrase of 15 or more characters." and "An administrator can also set the minimum with a management profile." The second step loses "Talos Labs does not change it."
  - `fix.commands` stays `[]`. The document cannot be one copyable line.
  - `fix.verify` is unchanged.
  - `effort: "two_minutes"`, `sideEffects: "workflow"` ("May change how you work").
  - `explanation`, `guided.headline` and `guided.why` are unchanged.
  - The number 15 appears in the strings through template literals on `CIS_MIN_PASSWORD_LENGTH`, so the rule file has one source. A Rust test reads that constant from the `.ts` file and pins it to `account_policy::MIN_LENGTH`.

| field | text | characters | syllables per word |
|---|---|---|---|
| `confirmTitle` | Make new passwords 15 or longer? | 32 (cap 40, ends "?") | 1.40 |
| `confirmVerb` | Set it to 15 | 12 | 1.00 |
| `confirmNote` | Every account on this Mac gets the new minimum at its next password change. Passwords in use now keep working. | 110 | 1.40 |
| `reversible` | Undo it on this check's page. | 29 (cap 80) | 1.17 |
| `guided.verb` | Set it to 15 | 12 (cap 22; not "Details", which `guided-strings.test.ts` keeps for manual rules) | 1.00 |
| `guided.done` | Done. New passwords need 15 or more characters. | 47 (cap 50, one sentence after "Done.") | n/a |

None carries a word from `GUIDED_BANNED_WORDS` ("policy" is one) or from the never list (safe, protected, secure, clean, fine). None has an em-dash.

### Desktop, `apps/desktop/src`

- `components/FixCard.tsx` `choiceFor`: `"account_policy"` maps to `{ kind: "none" }`. The manual-route summary today says "Do it in System Settings instead" when a rule has no settings path and no command. For 017 it reads "Do it yourself instead". This is a third branch for a rule with neither.
- `components/fix-copy.ts`:
  - `doneLabel("TL-MAC-017")` reads "Done. New passwords need {n} or more characters.", with n from the plan.
  - The undo's done line is "Done. The minimum is gone."
  - The numbers and kept lines are as in section 3.1.
  - `fixErrorCopy` gains the rule id. For 017 with `precondition_changed` at preview it says "Someone already set this Mac's password requirements in a way Talos Labs leaves alone." with `["close"]`. At apply, the existing "This setting changed since the check-up..." is right.
- `adapters/demo-fix.ts`: a scripted plan with a `policy` block built from the stock fixture. The harness records no policy text.

## 7. Tests

### Rust (`cargo test -p talos-desktop`)

In the new `fix/tests_account_policy.rs`:

- `the_merge_refuses_unknown_shapes`. Each item in section 2.3 gives `PreconditionChanged`: an unknown category, an unknown entry key, a `<data>` value, an identifier with a control character, 33 entries, our identifier already present (add), our identifier absent, twice, or edited (undo), a `ProfilePayload:` identifier, stdout over 64 KiB, a wrong preamble, trailing text after the plist, a non-zero exit, and an enrolled `profiles` output.
- `the_merge_keeps_every_category`. Starting from the CIS text in `password_policy.rs:85-110` with its `.{15,}` entry swapped for the stock `.{4,}+` entry: `policyCategoryAuthentication` comes back equal as a value, and `policyCategoryPasswordContent` is `[entry(15), stock]`.
- `the_entry_binds_only_a_number`. For n in 1, 9, 15, 99, 255: serialise `entry(n)`, replace the decimal n with `{min}`, and assert every result is the same string. The only formatted values in `entry` are `min`. Its signature takes a `u8` and nothing else.
- `undo_of_add_is_the_capture`. Over the stock fixture, the CIS lockout capture, a history capture, an expiry capture and the preamble-only capture: parsing `undo(add(x))` gives `x`.
- `the_collector_reads_the_payload_as_15_and_set_by_app`. `parse_pwpolicy("Getting global account policies\n" + payload)` gives `min_length: Some(15)` and `set_by_app: true`, with the stock entry first or second in the array, using the max rule.
- `no_prefix_of_the_payload_parses`, macOS only. Run CoreFoundation's `CFPropertyListCreateWithData` (through `core-foundation` 0.10, already in `Cargo.lock`, added as a dev-dependency) over every proper prefix of the stock merge. Only prefixes that differ from the full document by trailing whitespace may parse.
- `a_socket_stdin_reports_the_buffered_size`. Make a socketpair, set `SO_SNDBUF` to 64 KiB, write a 32 KiB payload, shut down, and assert `std::fs::metadata("/dev/fd/<peer>").len() == 32768`. This pins the macOS behaviour that section 1.1 relies on.
- `the_plan_hash_changes_when_previous_changes`. Two captures that differ by one lockout integer give different `previous_sha256` and `payload_sha256`. The same capture twice gives identical bytes and digests.
- `apply_refuses_when_the_rules_changed_since_preview`. A stubbed capture returns a different policy at apply. The result is `Err(PreconditionChanged)`, and the `FakeAdmin` saw no run.
- `a_read_back_that_differs_is_command_failed`. A stubbed read-back drops one kept entry, and the outcome is `failed(CommandFailed, Some(0))`.

In `fix/tests_admin.rs`:

- `stdin_bytes_reach_the_tool`. `UnprivilegedLauncher` gains a socketpair mode that copies Apple's layout: the child's fd 0 and fd 1 are one end of the pair. It launches `/usr/bin/shasum -a 256 /dev/stdin` through the same `feed` function the real launcher uses. The digest read back from the pipe equals the plan's `payload_sha256`.
- `a_late_or_short_feed_fails_the_step`. The launcher hands back a peer that is already closed, so `feed` gets `EPIPE`. The item is `Failed(Some(0), _)` and the job goes on.

In `catalog.rs` tests:

- `only_the_017_rows_carry_stdin`. Exactly two specs have a `Stdin::AccountPolicy` step: the 017 row and its revert. Both are admin. Both have exactly one step with the argv `-n /Local/Default -setaccountpolicies /dev/stdin`.
- `batchable_is_the_sixteen_rule_set` is unchanged, and 017 is pinned out. `fix_preview_batch` with 017 gives `invalid_choice`.
- `FixBin::ALL.len()` is 10. `/usr/bin/pwpolicy` exists.
- The revert row is found only by `revert_spec_for`.
- `rules_are_unique_and_slots_match_choices` gains an `AccountPolicy` arm.

In `admin_osascript.rs` tests:

- `the_osascript_backend_refuses_pipe_bytes`. Any item with `stdin` gives `nothing_ran(CommandFailed)`, and no script is built.

New `tests/fix_no_disk.rs`, a grep test in the style of `tests/fix_no_shell.rs`. The non-test bodies of `src/fix/account_policy.rs`, `admin_authorization.rs`, `admin.rs` and `run.rs` contain none of `std::fs::write`, `File::create`, `OpenOptions`, `tempfile`, `temp_dir`, `TMPDIR`, `/tmp`, `mkdtemp`, `mkdirat`. A runtime twin runs `apply_with` for 017 over the socketpair launcher with `TMPDIR` and `HOME` pointed at two empty scratch folders, and asserts both are still empty afterwards.

`tests/fix_catalog_contract.rs`: `choice_name` gains `Choice::AccountPolicy => "account_policy"`. The `in_app` set gains 017.

Only if the fallback in 1.2 lands:

- `the_policy_dir_is_removed_on_every_path`. Run with a launcher that succeeds, one whose launch fails, a cancel before the launch, a pipe held past the budget, and a panic inside the closure under `catch_unwind`. Each time, the folder and the file are gone afterwards.
- `the_policy_dir_is_0700_owned_and_fresh`. A pre-existing folder at the name refuses. A symlink planted at the name refuses. The file is opened `O_EXCL | O_NOFOLLOW` with mode 0600.
- `stale_policy_dirs_are_swept`.

### Core (`pnpm --filter @talos/core test`)

- `test/rules/tl-mac-017.test.ts`, the rule flip. `apply.kind` is `"in_app"`, `choice` is `"account_policy"`, `needsPassword` is true, `recheck` is `["passwordPolicy"]`. `confirmTitle` ends with "?" and is at most 40 characters. The summary is the new text. The steps still never mention pwpolicy or Terminal. `commands` is still `[]`. A new evidence case: `setByApp` true and false.
- `test/engine/guided-strings.test.ts`: `MANUAL` drops 017. The verb is not "Details".
- The plan test: 017 at `review` lands in `worthALook` only. 017 forced to `fail` is still not a step (`LEFT_ALONE`). `allowed.batch` and `allowed.fix` never hold 017.
- `fixtures/fix-catalog.json` is regenerated: 017 is `in_app`, `choice: "account_policy"`, `batchable: false`.
- Guard and fixtures: `setByApp` in `system-state.guard.ts`, `test/domain/guard.test.ts`, `test/helpers/canary-state.ts`, every fixture under `fixtures/` and `src/fixtures/` that carries `passwordPolicy`, and the `evaluate` snapshot.

### Desktop (`pnpm --filter @talos/desktop test`)

- `FixSheet` shows the numbers and kept lines from `plan.policy`. It shows the document only inside "What will run".
- `choiceFor` maps 017 to `none`.
- The undo button appears only with `setByApp`.
- `fixErrorCopy` has the 017 refusal line.
- The demo plan records no policy text.

## 8. SECURITY-MODEL sentences that change

All in `docs/design/SECURITY-DETAILS.md`, in the same commit as the code.

- **:34, Pwpolicy row.** "password policy" becomes "password policy (`getaccountpolicies`). The fix engine also runs `-n /Local/Default -getaccountpolicies` as the user, through its own read path, at 017's preview, again at apply, and once after the write."
- **:38, Profiles row.** "..., watch only" becomes "..., watch, and the 017 preview (`status -type enrollment`; an enrolled Mac is refused)".
- **:193.** "Eighteen rules have an entry (002, ..., 034)." becomes "Nineteen rules have an entry (002, 003, 007, 008, 009, 011, 013, 015, 016, 017, 019, 020, 021, 022, 029, 030, 032, 033, 034). A second static, `REVERT_CATALOG`, holds one row, the 017 undo. It is reached only by `fix_preview` with `{ kind: "revert" }`."
- **:194, the FixBin list.** Add "`pwpolicy` (017 only: `-n /Local/Default -setaccountpolicies /dev/stdin`)".
- **:195.** Append: "017 has no bound argument. Its one bound value is the document Rust writes on the launch's pipe (next bullet)."
- **New bullet after :195.** "TL-MAC-017 writes the Mac's account password rules. At preview, Rust reads them as the user. It refuses a set outside the three documented categories and the four documented entry keys, and it refuses a Mac enrolled in MDM. It adds one compiled-in entry whose only variable is a number (`com.taloslabs.minimumlength`, 15 characters) and keeps every entry it read. It holds the XML and its sha256 in the plan. At apply it reads the rules again and refuses with `precondition_changed` if they changed. It writes the bytes into the socket `AuthorizationExecuteWithPrivileges` returns, which the tool reads as `/dev/stdin`. Then it reads the rules back and compares. No file is written. If the tool reads before the bytes arrive, it gets nothing or a prefix, which does not parse, and nothing changes. The undo removes that one entry the same way."
- **:201.** Append: "For 017 the plan also returns the new and the current minimum, whether other rules are kept, and the exact document with its sha256. The sheet shows the numbers, and Developer mode shows the document."
- **:202.** "(020 when Remote Management came on)" becomes "(020 when Remote Management came on; 017 when the rules read again at apply differ from the ones read at preview)".
- **:208.** "launches one `AuthorizationExecuteWithPrivileges` per catalogue step through it with the absolute program path and its literal argv, read to EOF on the pipe" becomes "launches one `AuthorizationExecuteWithPrivileges` per catalogue step through it with the absolute program path and its literal argv, writes nothing on the pipe but the 017 document its plan holds, closes the write side, and reads to EOF". "The osascript path ... is compiled only under the `admin-osascript` feature" gains "; it refuses a step that carries pipe bytes, so 017 runs only on the authorization backend".
- **:219.** After "That is 16 rules (...)": "017 never joins: its choice is `account_policy`, which is Rust's own read of the Mac, and a test pins it out of the set."
- **:232, "What can never happen".** Append: "A policy cannot come from the webview either: it sends no policy text, and Rust reads the Mac's own rules and adds one fixed entry." Add a bullet: "A policy file cannot be swapped: the 017 document never touches disk. It goes from the plan in Rust memory to the root tool's stdin over the socket only the app and that tool hold."
- **:305.** "Fix plans live in Rust memory for five minutes and are never written to disk" becomes "Fix plans, the 017 policy document among them, live in Rust memory for five minutes and are never written to disk".
- **Known limits.** Add: "017 replaces the whole set of account rules. Talos Labs keeps every rule it read and adds one. A rule an administrator adds between the apply-time read and the root write, which happens inside the password dialog, is lost. The read-back reports it as a failure. The rules a profile sets are not recognised by name. The MDM check is the guard."

Docs that change beside it:

- `docs/RULES.md:42`, the 017 row, and `:72` (017 stays under review).
- `docs/archive/DESIGN-V03.md:539`, the guided row: verb "Set it to 15", done "Done. New passwords need 15 or more characters.".
- `docs/archive/DESIGN-ITERATION-5.md` decision "Two catalogue rows" and section 8's 017 bullet: a pointer to this file.
- `docs/TASKS.md` row 45.

## 9. What only a real Mac can verify

None of these was run while writing this design. Each one needs root, a password dialog or a second account. Run them in order and stop at the first surprise.

**0. Keep a copy and record the starting state.**

```sh
mkdir -p ~/talos-017 && cd ~/talos-017
pwpolicy -getaccountpolicies > before.txt
tail -n +2 before.txt > before.plist && plutil -lint before.plist
pwpolicy -u "$USER" -authentication-allowed
profiles status -type enrollment
```

To restore at any point (your own act, with a file you own):

```sh
sudo pwpolicy -n /Local/Default -setaccountpolicies ~/talos-017/before.plist
```

**1. Root pwpolicy reads a policy from a socket on stdin.** This is an identity write. The bytes are buffered before the tool starts, so it tests the socket and not the race. The script runs as root and spawns pwpolicy itself. Running pwpolicy under `sudo` would not test this: with `use_pty`, sudo relays stdin through its own pipe or pty.

```sh
cat > ~/talos-017/feed.py <<'EOF'
import socket, subprocess, sys
data = open(sys.argv[1], 'rb').read()
mode = sys.argv[2] if len(sys.argv) > 2 else 'whole'
if mode == 'empty': data = b''
if mode == 'half': data = data[:len(data) // 2]
a, b = socket.socketpair()
a.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 65536)
a.sendall(data); a.shutdown(socket.SHUT_WR)
p = subprocess.Popen(['/usr/bin/pwpolicy', '-n', '/Local/Default', '-setaccountpolicies', '/dev/stdin'], stdin=b, stdout=b)
b.close()
print(a.makefile('rb').read().decode(errors='replace'))
print('exit', p.wait())
EOF
sudo /usr/bin/python3 ~/talos-017/feed.py ~/talos-017/before.plist whole
pwpolicy -getaccountpolicies | tail -n +2 > ~/talos-017/after-identity.plist
diff <(plutil -convert xml1 -o - ~/talos-017/before.plist) <(plutil -convert xml1 -o - ~/talos-017/after-identity.plist) && echo same
```

Read back: "Setting global account policies", `exit 0` and `same`. If pwpolicy refuses `/dev/stdin`, the stdin route is out and section 1.2 applies.

**2. A late or cut document fails closed.** Run the script again with `empty`, then with `half`, and run the `diff` after each. Read back a non-zero exit, then "Failed to read policies from </dev/stdin>" and "Unable to get policies from file </dev/stdin>" respectively, and `same` both times. Record the two exit codes.

**3. The app's own route, identity first.** Add an ignored probe beside `probe_real_dialog` in `fix/tests_admin.rs`: `probe_policy_identity`. It captures the rules. It refuses unless the capture passes section 2.3. It writes the capture back unchanged through `SecurityLauncher` with the stdin feed. It reads back and asserts equality. It prints the microseconds from the call's return to the end of the write, and the pipe bytes (test only). `TALOS_PROBE_RUNS=20` repeats it.

```sh
cd apps/desktop/src-tauri
cargo test -p talos-desktop probe_policy_identity -- --ignored --nocapture
```

Read back: one dialog, "identity ok" on every run, no "Failed to read policies", and no "You have no controlling tty". That last string would mean pwpolicy did not see itself as root. Then run the `diff` from step 1 and expect `same`. This is the step that turns the header's sentence into a fact.

**4. The fix from the app** (`pnpm desktop`, the 017 detail page, "Set it to 15…").

```sh
pwpolicy -getaccountpolicies | grep -A1 policyIdentifier
pwpolicy -u "$USER" -authentication-allowed
ps -o pid,ppid,stat,comm | grep Z
```

Read back: `com.taloslabs.minimumlength`, and `com.apple.defaultpasswordpolicy` still present. Note whether the order is the one sent. Authentication is still allowed. No zombie rows. The check-up shows 017 passing.

**5. Passwords in use keep working.**
- Lock the screen (Control-Command-Q) and unlock with the current password.
- Run `sudo -k; sudo -v`.
- Log out and back in.
- If FileVault is on, restart and unlock at the FileVault screen.

All of these should accept the current password.

**6. A short new password is refused.** In System Settings > Users & Groups, open "Add User…" and enter a 14-character password, then Cancel. Open your own account's Change Password with a 14-character new password, then Cancel. Record the refusal text, then repeat once with the Mac set to another language. Do not complete either change.

**7. The undo from the app** ("Take it off…"). Run the `diff` from step 1 against `before.plist` and expect `same`. The check-up shows 017 as worth a look again.

**8. On a VM only, the cases this Mac does not have.**
- A lockout kept: set the CIS text from `password_policy.rs:85-110` with its 15 entry swapped for the stock one. Run the fix. `pwpolicy -getaccountpolicies | grep policyContent -A1` still shows both lockout lines. Undo, and the set is the same as before.
- No rules at all: `sudo pwpolicy -clearaccountpolicies; pwpolicy -getaccountpolicies; echo $?`. Record the exact output for item 3 of section 2.3, then restore.

**9. A managed Mac, if one is at hand.** With a passcode profile installed, run `profiles status -type enrollment` and `pwpolicy -getaccountpolicies | grep -A1 policyIdentifier`. Record the identifiers, so the guesses in item 7 of section 2.3 can be replaced by what macOS writes.

## 10. Files

- Rust:
  - new `apps/desktop/src-tauri/src/fix/account_policy.rs`
  - `apps/desktop/src-tauri/src/fix/catalog.rs`
  - `apps/desktop/src-tauri/src/fix/plan.rs`: `Bound.account_policy`, `FixPlan.policy`
  - `apps/desktop/src-tauri/src/fix/run.rs`: the bind arm, `Precondition::PolicyUnchanged`, the read-back, `prompt_for`, the revert lookup
  - `apps/desktop/src-tauri/src/fix/mod.rs`: `FixChoice::Revert`
  - `apps/desktop/src-tauri/src/fix/admin.rs`: `AdminStep.stdin`
  - `apps/desktop/src-tauri/src/fix/admin_authorization.rs`: `Launcher::launch` takes `stdin: Option<&[u8]>`, plus `feed` and `Launched.fed`
  - `apps/desktop/src-tauri/src/fix/admin_osascript.rs`: the refusal
  - `apps/desktop/src-tauri/src/collect/macos/password_policy.rs`
  - `apps/desktop/src-tauri/src/state.rs`
  - the tests named in section 7
  - `apps/desktop/src-tauri/Cargo.toml`: the `core-foundation` dev-dependency
- Core:
  - `packages/core/src/rules/macos/tl-mac-017.ts`
  - `packages/core/src/domain/{finding,system-state,system-state.guard}.ts`
  - `packages/core/src/ports/fix-port.ts`
  - the fixtures and tests named in section 7
- Desktop:
  - `apps/desktop/src/components/{FixCard.tsx,FixSheet.tsx,fix-copy.ts}`
  - `apps/desktop/src/screens/FindingDetail.tsx`
  - `apps/desktop/src/adapters/demo-fix.ts`
  - their tests
- Docs: as section 8.

The Rust rows, the TS flip, the regenerated `fix-catalog.json` and the collector field land in one commit. `tests/fix_catalog_contract.rs` requires the `in_app` set to match. As with 032 and 034, the real-Mac pass in section 9 gates shipping the row, not the tests.

## 11. Open decisions

1. The journal records the undo as a 017 preview and apply, because both rows carry the rule id. The chat's scope then shows a "fixed" outcome for an undo. Should the journal gain an `undo` word on `fix_previewed` and `fix_applied` (a `docs/design/DESIGN-JOURNAL.md` schema change)? Or is that acceptable until someone notices?
2. 15 is the benchmark's number and the only one that makes the check pass. If you want a household-friendly 12, the check's threshold changes with it, in `CIS_MIN_PASSWORD_LENGTH` and in the RULES.md row. It is one number in both places.
3. The fallback in 1.2 exists on paper only. If step 3 of section 9 fails, should 017 ship on the fallback with its few-millisecond same-user window, or stay manual?

## 12. As built (2026-10-20)

Built in 54d89a8 (talos-labs-77), with the docs and the desktop tests in the next commit. Nothing was run on a real Mac. Section 9's checks gate shipping.

the maintainer's answers to section 11: the minimum is 15 (question 2). If step 3 of section 9 fails, 017 stays manual and the fallback in 1.2 is not built (question 3). Question 1, the journal's `undo` word, is still open: the undo is journaled as a 017 preview and apply.

What was built, by file:

- `src-tauri/src/fix/account_policy.rs`: the entry, the parse and its refusals, the add and remove merges, the plan, the MDM check, the apply-time re-read and the read-back.
- `src-tauri/src/fix/catalog.rs`: `FixBin::Pwpolicy`, `Stdin::AccountPolicy`, the 017 row in `FIX_CATALOG` and its undo in `REVERT_CATALOG`, `Precondition::PolicyUnchanged`.
- `src-tauri/src/fix/admin_authorization.rs`: `check_stdin`, which lets only pwpolicy receive bytes and at most 32 KiB; the launch writes the plan's bytes on the pipe.
- `src-tauri/src/fix/admin_osascript.rs`: refuses a job whose steps carry pipe bytes, so 017 never runs on the fallback backend.
- `src-tauri/src/fix/run.rs` and `plan.rs`: the bind arm, the revert lookup, the read-back after `Done`, and the two prompts.
- `src-tauri/src/collect/macos/password_policy.rs`: the largest `.{N,}` and `setByApp`.
- `src-tauri/tests/fix_no_disk.rs`: a grep over the modules that carry the document, and a run with `TMPDIR` and `HOME` on empty folders that stay empty.
- `packages/core`: `FixApplyChoice` `account_policy`, `FixChoice` `revert`, `FixPlan.policy`, `PasswordPolicy.setByApp`, the rule's apply block and strings, the fixtures.
- `apps/desktop`: `components/PolicyUndo.tsx`, the 017 lines in `FixSheet.tsx` and `fix-copy.ts`, the `account_policy` choice in `FixCard.tsx`, the demo plan in `adapters/demo-fix.ts`, and the undo verdict in `scan/useFix.ts`, which shares hunks with the chat side's scan work and goes in with the maintainer's next commit.

Differences from the design:

- The undo is a card on the check's page, not a bare button. Its heading is "Set by Talos Labs", its line "Talos Labs set this password minimum. You can take it off again.", its button "Take it off…" with the caption "macOS may ask for your password."
- The undo's recheck verdict passes when `setByApp` reads false, although the check goes back to review (`verdictFor` in `scan/useFix.ts`). After an undo the card never says "Now passes".
- The done line of every expert fix sheet lost its "+N points" clause. The number was false under the critical cap, and "points" is a banned word.
- Everything else follows sections 2 to 8: the strings, the refusals, the prompts, the binding and the read-back.

Tests:

| suite | 017 tests |
|---|---|
| Rust `fix::tests_account_policy` | 16 |
| Rust `tests/fix_no_disk.rs` | 2 |
| core `test/rules/tl-mac-017.test.ts` (3) and the 017 case in `test/guided/plan.test.ts` (1) | 4 |
| desktop `screens.test.ts`, "TL-MAC-017, the password minimum" | 4 |

The full suites were green on the tree of 54d89a8: cargo lib 645 and 19 integration targets, core 1099, desktop 1708.
