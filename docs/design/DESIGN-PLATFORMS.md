# Windows and Linux proposal

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

Status: design, 2026-10-19, TASKS row 45. Nothing in this document is built. the maintainer's answers of 2026-10-19 (section 9): Windows starts after V1 ships for macOS, and Linux is not for now. the maintainer asked for Windows and Linux support. This document plans it in four phases, and each phase ships something true on its own: the read-only check-up, in-app fixes behind the OS's own elevation, the background watch, and signed packages. Targets: Windows 11 version 24H2 and later, Home and Pro. Ubuntu 24.04 LTS Desktop (GNOME 46) first. Fedora Workstation (the current release, GNOME) second.

`docs/design/SECURITY-DETAILS.md` keeps its four boundaries on every OS. Code collects and judges. The model gets ids and enums only. Nothing runs that is not a compiled-in catalogue row. Every change waits for the person's tap and the OS's own elevation prompt. No shell. Collectors are read-only and never run as administrator or root. Section 6 lists what changes in each boundary per OS and what stays word for word.

Facts about the tree were checked on 2026-10-19 against the files named below. Facts about Windows, Linux and the CIS benchmarks were checked against public sources the same day. A fact I could not confirm is marked "unverified" where it is used, and section 11 lists them all. This Mac cannot compile, run or test Windows or Linux code; section 7 says what that means.

## State of the tree this document starts from

- The schema is mostly OS-neutral. `packages/core/src/domain/system-state.ts` has `Os = "macos" | "windows" | "linux"`. `DiskEncryptionMethod` already lists `bitlocker` and `luks`, `MalwareEngine` lists `defender`, `BackupMethod` lists `windows_backup`. Some field names are macOS words: `PlatformIntegrity.inserts` (`dyldInsertSet`, `loginHookSet`, `launchdConfPresent`), `RemoteAccess.airdrop` and `remoteAppleEvents`, `LaunchItem.plistPath`.
- The engine is ready. `evaluateRule` in `packages/core/src/engine/evaluate.ts` returns `not_applicable` when `rule.os` does not include `ctx.os`. All 36 rules declare `os: MACOS_ONLY`.
- The catalogue is not chosen by `Os`. `MACOS_CATALOG` is imported by 27 production files outside the catalogue itself: 18 under `apps/desktop/src` (among them `app/container.ts`, which exports `catalog = MACOS_CATALOG`, `checkup/rows.ts`, `guided/plan.ts`, `guided/landing.ts`, `chat/useChat.ts`, `daily/useDailyBrief.ts`, `journal/record.ts` and every explainer adapter) and 9 under `packages/core/src` (`activity/label.ts`, `chat/whatif.ts`, `chat/writeup.ts`, `explainer/remote.ts`, `explainer/watch-prompt.ts`, `guided/next.ts`, `guided/plan.ts`, `journal/scope.ts`, `watch/cases.ts`).
- `packages/core/src/fixtures/windows-minimal.ts` fills four sections (BitLocker, the firewall, SmartScreen, Defender) and marks the other 13 `not_supported_on_os`. Under the macOS catalogue every rule on it is `not_applicable`.
- Rust. `collect/mod.rs` dispatches to `collect::macos` under `cfg(target_os = "macos")` and answers `not_supported_on_os` for every section elsewhere. `exec::Bin` lists 28 macOS programs by absolute path. The admin path is `fix/admin_authorization.rs` (Authorization Services). `fix/pty.rs` uses `openpty`. `tray.rs` uses `objc2_app_kit` for the wake observer and `ActivationPolicy` for the Dock. `ai/claude_code.rs` checks Claude Code with `/usr/bin/codesign` and runs it under `/private/tmp`.
- The tree does not build for Windows or Linux today. `Cargo.toml` takes `objc2`, `objc2-foundation`, `objc2-app-kit`, `block2` and `security-framework` as plain dependencies. `tray.rs`, `commands.rs` and `fix/admin_authorization.rs` use them without a `cfg` gate. `lib.rs` calls `set_activation_policy`, which Tauri offers on macOS only. `tauri.conf.json` names `externalBin: ["binaries/talos-ai"]` and runs `sh sidecar/build.sh` before every build, and the Swift helper builds only with Xcode. I did not confirm this with a build, since this Mac has no Windows or Linux target; it follows from the source.
- `Fail::io` and `is_permission_error` in `collect/` compare `raw_os_error()` with `libc::EPERM` and `libc::EACCES`. On Windows `raw_os_error()` is a Win32 code (`ERROR_ACCESS_DENIED` is 5, the same number as `EIO`), so the comparison would misfile a denial as a collector error.
- `keyring` 4.2 in `Cargo.lock` already carries the Windows credential store and the Secret Service store (`windows-native-keyring-store`, `zbus-secret-service-keyring-store`).
- `vendor/tray-icon` (0.25.1 with the macOS patch) has two Linux backends: `libappindicator` (the default, GTK) and `ksni` (StatusNotifierItem over D-Bus, no system library). With both features on, it uses `ksni`. The `ksni` backend sends `TrayIconEvent::Click` with the pointer position and an empty rectangle; the AppIndicator backend sends no click.
- CI is `.github/workflows/ci.yml`: one job on `macos-latest`.
- Copy. `apps/desktop/src/guided/copy.ts` says "Mac" or "macOS" on 58 lines. The explainer prompts (`packages/core/src/explainer/{system-prompt,remote,watch-prompt,on-device-prompt}.ts`) say "Mac" in 10 places.

## Decisions taken where the brief left room

1. **Phase 1 starts by making the tree build on Windows and Linux.** The macOS-only crates move under `[target.'cfg(target_os = "macos")'.dependencies]`, their call sites get a `cfg` gate, and the Swift helper moves into `tauri.macos.conf.json`. Why: nothing else here can be tested until `cargo test` runs on a Windows and a Linux runner, and the macOS build must come out the same while it happens.
2. **On Windows the collectors run no program in phase 1.** Every read is a registry read (`winreg`), a WMI query (`wmi`), or a COM or Win32 call (`windows`). `netsh` is not used. Why: `netsh`, `manage-bde`, `powercfg` and `sc` print text in the display language, so a parser written on an English machine breaks on a French one; the APIs return typed values; and an allow-list with nothing on it cannot be misused.
3. **A read that needs administrator or root rights is "Couldn't check" in phase 1, never a prompt.** The section, or the nested part of it, is `unavailable` with the existing reason `needs_admin`, and the rules that need it are `unknown`. Why: collectors never run elevated (Boundary 1), and a check-up that raises a password prompt is the complaint the maintainer already had on macOS (DESIGN-HOME-V2 section 4).
4. **Every schema addition is an optional field that macOS never sets.** Why: the macOS collectors, the five core fixtures, `packages/core/fixtures/*.json` and `tests/serde_roundtrip.rs` stay byte-identical. A rule that reads an absent field gets `unknown` with `not_supported_on_os` from one helper.
5. **No new top-level section in phases 1 to 3.** Why: `SECTION_KEYS` drives the 17 area rows of the diagnosing panel, `CHECKUP.areas`, the journal's section ids, the watch's freshness and the Rust contract test, and a new key touches all of them. Every Windows and Linux concept in this document fits one of the 17 sections (section 4.1).
6. **The catalogue is chosen by `Os`.** `catalogFor(os)` in a new `packages/core/src/rules/index.ts` returns `MACOS_CATALOG`, `WINDOWS_CATALOG` or `LINUX_CATALOG`, each with its own version and `cisEdition`. Why: a report carries one `cisEdition`, and rule ids are already unique across the three prefixes (`TL-MAC-`, `TL-WIN-`, `TL-LNX-`; the watch's `^TL-(MAC|WIN|LNX|ANY)-` pattern allows them), so the journal and the watch need no change.
7. **One Linux catalogue for Ubuntu and Fedora.** Distro differences are paths and unit names inside the collector, never in a rule. The catalogue cites the CIS Ubuntu Linux 24.04 LTS Benchmark. Why: a rule says "the firewall is on"; whether that is `ufw` or `firewalld` is the collector's business, as `socketfilterfw` is on macOS. CIS publishes no current Fedora benchmark (section 2.2).
8. **Phase 1 has no in-app fix.** Every row is a settings link ("I'll show you where") or, where the OS has no page for the setting, a walk card with the steps ("I'll show you how"). The panel's primary is "Show me where". Why: the read-only check-up is useful alone, and the privilege path is the riskiest new code, so it gets its own phase and its own real-machine pass. The brief asked for "I'll show you where" on every row; a row whose setting has no page (Secure Boot, LUKS, an SSH key, a Windows Guest account) cannot say "where" truthfully, so it says "how" and keeps the same walk.
9. **Windows fixes run through one signed helper, elevated once per plan or batch.** `talos-elevate.exe` is installed beside the app under Program Files. The app checks its Authenticode signature, then starts it with `ShellExecuteExW` and the `runas` verb, passing rule ids and nothing else. The helper rebuilds every command line from its own compiled table, runs the rows and reports through its exit code. No PowerShell, no script text, no shell. Why: Windows gives an unelevated process no credential it can reuse later, as an `AuthorizationRef` is on macOS. Keeping one elevated process alive for the session would be the privileged helper that Boundary 4 forbids. One prompt per batch is the closest match that does not.
10. **Linux fixes run through one root-owned helper under one polkit action.** `/usr/bin/pkexec /usr/libexec/talos-labs/talos-elevate <rule ids>`, action `si.taloslabs.desktop.fix`, default `auth_admin_keep`. No `sudo`, no shell. Why: pkexec can match an action on the first argument as well as the program (`org.freedesktop.policykit.exec.argv1`), so one action per row is possible. But polkit keeps an `auth_admin_keep` answer per action and per subject, so a batch of four rows under four actions would ask four times. One action for the helper asks once per batch. Its subject is the process that runs pkexec (pkexec builds it from its parent's pid and start time), so the long-lived app process keeps the answer for 300 s, enough for a single fix right after a batch, and no other process shares it.
11. **The Linux watch starts from an XDG autostart entry, not a hand-written systemd user unit.** `tauri-plugin-autostart` already writes `~/.config/autostart/<app>.desktop` on Linux through `auto-launch` (which hard-codes `~/.config` and ignores `XDG_CONFIG_HOME`). Why: the watch is the app itself, with a tray and a webview, so it needs the graphical session's environment (the display, the session bus). The desktop session starts autostart entries on GNOME and KDE, and on systemd desktops `systemd-xdg-autostart-generator` turns them into user units bound to the session. A hand-written user unit has to be bound to `graphical-session.target` by hand, and not every desktop starts that target.
12. **The Linux tray uses the `ksni` backend, and a click opens the main window on the watch card.** There is no 320 px popover on Linux. Why: Tauri's tray guide says clicks are not emitted on Linux; that is the AppIndicator backend, which also panics at start when neither `libayatana-appindicator3.so.1` nor `libappindicator3.so.1` is installed (`libappindicator-sys` loads them at run time). `ksni` needs no system library and sends clicks. It reports no icon rectangle, though, and Wayland does not let an app place its own window, so a popover cannot sit under the icon.
13. **The Windows watch starts from the per-user Run key, not a scheduled task.** Rust writes one value, `Talos Labs`, under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, holding the quoted canonical path of its own executable and `--watch`, through `winreg`, and deletes it when the watch switch goes off. It does not use `tauri-plugin-autostart` on Windows: the plugin's `auto-launch` 0.6 tries the machine-wide `HKLM` Run key first and falls back to `HKCU`, so a launch with an administrator token would start the watch for every account. Why: a scheduled task is the persistence mechanism that the Windows background-programs rule reviews and that security tools flag. The Run entry shows in Settings > Apps > Startup, where the person can switch it off.
14. **Packages: NSIS per-machine on Windows; .deb and .rpm on Linux. No MSI at first. No AppImage, Flatpak or Snap.** Why: the elevated helper must sit in a folder only an administrator can write, or any program running as the person could swap it before the next UAC prompt; NSIS `perMachine` installs to Program Files. AppImage and Flatpak cannot install a root-owned helper or a polkit policy, so they could never offer an in-app fix, and Flatpak hides the host's `/etc` and `systemctl`, so half the check-up would read "Couldn't check". MSI exists for company deployment, which is not this audience.
15. **ChatGPT works on Windows and Linux from phase 1. The Claude plan route waits. "On this Mac" is absent.** Why: the ChatGPT route is Rust OAuth plus a webview `fetch` and needs only the keyring store, which `keyring` 4.2 already brings. The Claude route checks Anthropic's binary with `codesign` before every launch; Windows and Linux need their own check first (Authenticode on Windows; on Linux there is no signature, only the manifest's sha256). Until then the Windows and Linux builds set `TALOS_CLAUDE_PLAN_OFF`, the existing kill switch, and the row reads "Not available yet".
16. **Linux has no malware-protection rule.** Ubuntu and Fedora ship no real-time malware protection. ClamAV is an on-demand scanner, not that. The app says so in "What did you check?" and in the answer to "What will you read?". Why: a rule that passes on ClamAV would be false comfort, and a rule that fails on every Linux machine would be a fixed penalty with no fix.
17. **CI runners are pinned: `ubuntu-24.04` and `windows-2025`.** Why: `-latest` labels move without notice. `windows-2025` is Windows Server 2025, not Windows 11, and section 7 reads its results with that in mind.
18. **Ubuntu 26.04 LTS is not a phase-1 target.** Its release was due in April 2026; I did not check what it changed. the maintainer asked for 24.04 first. The Linux collectors read files and units that are older than both releases, and a 26.04 pass is listed in section 7.4.

## 1. Phases and scope

Each phase is releasable to testers when it ends. Public release of any phase waits for phase 4's signing, the same rule the readme sets for macOS today ("Do not hand an unsigned build to anyone"). Open question 4 asks whether to buy the Windows certificate now, because its validation takes weeks.

### 1.1 Phase 1: the read-only check-up

What ships:

- Windows and Linux builds of the app with the home as it is on macOS: the panel's READY, DIAGNOSING and RESULT states, the grade ring, the urgent line, the one tick list in severity order, Details with the expert screens, the chat with its grammars and chips, the daily reading.
- The collectors of section 3 and the two catalogues of section 2. The score, the grade and the critical cap are the engine's, unchanged.
- Every row carries "I'll show you where" (a Settings page exists) or "I'll show you how" (no page exists; the walk card shows the steps). The walk takes the rows one at a time, opens the page through Rust's closed pane list, and re-reads the section until the rule passes or the person moves on. This is the existing `deep_link` path (`watch` and `watchEvery` in `FixApply`), plus one new note for `manual` rows (section 5, item 4).
- ChatGPT as the AI. The Claude plan row reads "Not available yet". On this Mac is not drawn.

Not in phase 1: in-app fixes, "Fix these for me", the password line, the batch, the background watch and its tray, the Claude plan route, backups, the app scan (`platformIntegrity.apps`), `Check again` as a paid action (open question 3).

Exit: `.github/workflows/platforms.yml` green on both runners; the real-machine pass of section 7.4 on one Windows 11 Home laptop, one Windows 11 Pro machine, one Ubuntu 24.04 desktop and one Fedora Workstation; each machine's `talos-collect` output, with names and paths replaced, becomes a core fixture.

### 1.2 Phase 2: in-app fixes behind the OS's elevation

What ships: single fixes and "Fix these for me" for the rows marked "in-app" in section 2's phase-2 column. Every Windows and Linux row, user-level and admin, is plain data in one small crate, `apps/desktop/src-tauri/crates/talos-elevate` (`src/rows.rs`), which also builds the helper binary. The app depends on its library for previews and for the user-level rows, so the sheet's "What will run" lines and the helper's commands come from the same table. The crate has no Tauri, no async runtime and no network dependency. The batch rules of Boundary 4 hold: a row with a choice, a passphrase or a page never joins a batch; the recheck is the verdict; nothing runs without the tap and the OS's prompt.

Windows, in order:

1. `fix_preview_batch` builds plans as today. Admin rows on Windows carry no bound slot, so the plan's command lines are fixed text.
2. `fix_apply_batch` runs user-level rows as today (`privileged::run_user`, no shell). For admin rows it checks `talos-elevate.exe`: it must sit in the app's own install folder, canonicalised, under `%ProgramFiles%`, and `WinVerifyTrust` must pass with the same signer certificate as the running app (the thumbprint is compiled in at release; a debug build skips both checks).
3. It calls `ShellExecuteExW` with `lpVerb = "runas"`, `lpFile` = that absolute path, `lpParameters` = the rule ids joined by spaces (each matches `^TL-WIN-[0-9]{3}$`, so nothing needs quoting), `fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC`, `nShow = SW_HIDE`. When the person answers No, `ShellExecuteExW` fails with `ERROR_CANCELLED` (1223): every admin item is `not_run`, the outcome is `cancelled`, and the user-level phase does not start, as on macOS. An elevated child started this way has no standard handles (`SHELLEXECUTEINFOW` has none), which is why the exit code is the only channel back.
4. The helper refuses to run unless its token is elevated. It accepts at most 14 ids, no duplicates, each a row of `WIN_ADMIN_ROWS`. It runs each step by absolute path under the System32 folder (`GetSystemDirectoryW` plus a literal file name: `reg.exe`, `netsh.exe`, `sc.exe`) with literal arguments, `env_clear()` then `SystemRoot`, `windir` and `PATH` from the same call, `CREATE_NO_WINDOW`, 15 s per step, output discarded. It opens no file and no network connection, and exits.
5. Results come back through the exit code only: bit *i* (for *i* below 14) set means item *i* failed; exactly `0x40000000` means the helper refused before running anything. Any other value, such as an NTSTATUS crash code with the top bit set, marks every admin item `command_failed`, and the recheck decides. The app waits on the process handle with 120 s for the prompt plus 15 s per item.
6. One step is not a program: the Guest account. Its name is localised, and `net user` needs the name, so the helper disables the account whose SID ends in `-501` through `NetUserSetInfo` (level 1008, `UF_ACCOUNTDISABLE`). It is a closed `NativeOp` variant with no input; the sheet's "What will run" shows it as "Turn off the account Windows calls Guest".

Linux, in order:

1. Plans and user-level rows as on macOS. User-level rows on Linux are `gsettings set` lines (screen lock, desktop sharing), `systemctl --user disable --now` lines and the existing `chmod` and `ssh-keygen -p` rows; `fix/pty.rs` already builds on Linux.
2. Admin rows run as one call: `/usr/bin/pkexec /usr/libexec/talos-labs/talos-elevate <rule ids>`, with stdin null and `env_clear()` before pkexec. pkexec raises the session's polkit agent with the action's message ("Talos Labs wants to change security settings on this computer."). pkexec exits 126 when the person dismisses the dialog (`cancelled`, every item `not_run`) and 127 when authorization fails (`command_failed`, every item `not_run`). It needs a polkit agent in the session: GNOME Shell has one built in, and Plasma ships `polkit-kde-agent-1`. Without one, pkexec falls back to a text prompt on a terminal the app does not have, and the app gets 127. pkexec gives the helper a small environment of its own (`PATH`, `HOME`, `USER`, `LOGNAME`, `PKEXEC_UID`, and `LANG` and `TERM` when set), and no `DISPLAY`, since the policy carries no `allow_gui` annotation.
3. The helper refuses unless `geteuid()` is 0 and `PKEXEC_UID` is set. It accepts at most 6 ids, each a row of `LNX_ADMIN_ROWS`, and runs each step by absolute path with literal arguments: `/usr/sbin/ufw --force enable`, `/usr/bin/systemctl disable --now ssh.socket ssh.service` (Ubuntu) or `sshd.service` (Fedora), `/usr/bin/systemctl enable --now apt-daily.timer apt-daily-upgrade.timer`. One step kind is new: `WriteFixedFile`, a literal path and literal bytes compiled in, written to a temporary file in the same folder and renamed, mode 0644, owner root. It writes `/etc/apt/apt.conf.d/20auto-upgrades` with its two default lines. The sheet shows both lines in full. Why a file and not `dpkg-reconfigure unattended-upgrades`: that runs the package's maintainer scripts, which are shell.
4. The exit code carries the results, as on Windows, in 6 bits (bit *i* set means item *i* failed); 64 means refused. Unix exit codes are 8 bits and pkexec keeps 126 and 127 for itself, which is why a batch holds at most 6 admin rows. Linux has 4 admin rows in all.
5. The polkit policy file and the helper are installed by the .deb and the .rpm only (decision 14), root-owned, mode 0644 and 0755.

Rows that stay settings links in phase 2, on purpose: disk encryption on both OSes (recovery key flows belong to the OS, as FileVault does on macOS), Defender and tamper protection (tamper protection blocks programmatic changes by design, and the only script interface is PowerShell), Windows Update pause, SmartScreen, Linux auto-login (the GNOME Users panel raises its own polkit prompt, so the app adds nothing).

### 1.3 Phase 3: the background watch

What ships: the watch on both OSes, with the same rating, notification grades, baseline file, model call cap and playbook rules as on macOS (DESIGN-WATCH, DESIGN-SIMPLE section 6).

- Windows: the tray icon with a click that toggles the 320 px window. `tray::place` today centres the window under a top menu bar; it gains the taskbar edge (bottom, top, left or right, from `SHAppBarMessage(ABM_GETTASKBARPOS)`) and places the window on the inside of it. Autostart through the Run value of decision 13. Toasts through `tauri-plugin-notification`. Toasts carry the app's name and icon only for an installed app, whose Start menu shortcut gives Windows the AppUserModelID; under `pnpm desktop` they show as PowerShell. That is the macOS limit under Terminal again.
- Linux: the `ksni` tray (decision 12) with the menu (Check now, Open Talos Labs, Pause for an hour, Turn off the watch, Quit); a click opens the main window on the watch card (`OpenScreen::Watch`). Before the watch switch can go on, Rust checks that the session bus has an owner for `org.kde.StatusNotifierWatcher` (through `zbus`, added as a direct Linux dependency at the version `keyring`'s Secret Service backend already pulls). With no owner the switch is off and says "Your desktop shows no tray icons, so I can't sit in the background." Why: Fedora's GNOME shows no tray icons without an extension, and an invisible process watching the machine is what `lib.rs`'s `start_hidden` test already refuses on macOS. The check also reads the watcher's `IsStatusNotifierHostRegistered` property. Ubuntu 24.04's desktop installs `gnome-shell-extension-appindicator` (whether it is on by default is unverified); Fedora Workstation does not ship it (Fedora Workstation ticket 246 is still open).
- Notifications on Linux go through the desktop's notification service (`org.freedesktop.Notifications`), which the plugin uses.
- Probes: a per-OS table (`watch/probes_windows.rs`, `watch/probes_linux.rs`) under the existing `ProbeId` ids where the meaning matches, with new ids where it does not (section 3.7). A probe the OS has no source for is absent from that OS's table, and "What I watch" lists only that OS's rows.
- Playbook: each of the 25 rows gains an `os` list. The rows that cite Apple's Platform Security Guide are macOS only. The disconnect row becomes `Windows.Devices.Radios` (`Radio.SetStateAsync(Off)` on the Wi-Fi radio, no admin) on Windows and `/usr/bin/nmcli radio wifi off` (no root for the active session's user, unverified) on Linux; the block-incoming row becomes `netsh advfirewall set allprofiles firewallpolicy blockinbound,allowoutbound` through the helper on Windows and `ufw default deny incoming` through the helper on Linux. Whether `Windows.Devices.Radios` works from an unpackaged desktop app without admin is unverified; if it does not, the Windows disconnect row stays the existing "how" step.

### 1.4 Phase 4: packaging and signing

Windows:

- NSIS with `installMode: "perMachine"`, so the app and `talos-elevate.exe` land under Program Files and only an administrator can replace them. The installer raises one UAC prompt, which is expected for security software.
- WebView2: `webviewInstallMode` stays `downloadBootstrapper`, the default. Windows 11 ships the WebView2 runtime, so the bootstrapper only runs where someone removed it.
- Authenticode on `talos-desktop.exe`, `talos-elevate.exe`, the uninstaller and the installer, through `bundle.windows.signCommand`. Since June 2023 an OV code-signing key must live on hardware (a token or a cloud HSM); Tauri signs through `certificateThumbprint` for a certificate in the machine's store, or `signCommand` for a remote signer: Azure Trusted Signing through `artifact-signing-cli`, or an Azure Key Vault key through `relic`. An EV certificate no longer gets a SmartScreen head start (Tauri's Windows signing guide), so OV or Trusted Signing is enough; the choice is open question 4.
- SmartScreen reputation is earned per certificate over downloads. The first weeks after release, people will see "Windows protected your PC". I have not found a way around that and the shop page should say so.
- MSI (WiX) later, if a company asks for it.

Linux:

- `.deb` for Ubuntu and `.rpm` for Fedora from the Tauri bundler, with `bundle.linux.deb.files` and `bundle.linux.rpm.files` carrying `/usr/libexec/talos-labs/talos-elevate` and `/usr/share/polkit-1/actions/si.taloslabs.desktop.fix.policy`. Dependencies: the WebKitGTK 4.1 runtime, GTK 3, and the package that ships `pkexec` (`pkexec` on Ubuntu 24.04, `polkit` on Fedora; unverified).
- Signed repositories at taloslabs.si: an apt repository with a signed `Release` file, and a dnf repository with packages signed by `rpmsign`. Why a repository and not a download: the app has no updater (DESIGN-V02 excludes the Tauri updater), and a repository lets the OS's own updater deliver fixes to Talos Labs itself.

What each sandbox breaks, which is why decision 14 rejects them:

| Format | Collectors | In-app fixes | Watch | Other |
|---|---|---|---|---|
| AppImage | work: the host's `/etc`, `/proc`, `/sys` and `systemctl` are visible | none: no way to install a root-owned helper or a polkit policy | works if the tray library is bundled; the autostart entry points at a file the person may move | bundles its own WebKitGTK, which then misses the distro's security updates for the webview |
| Flatpak | most fail: `/etc` is the sandbox's unless `--filesystem=host-etc`, no host `systemctl` except through `flatpak-spawn --host`, which needs `--talk-name=org.freedesktop.Flatpak`, a full sandbox escape ; with `--share=network`, `/proc/net/tcp` shows the host's sockets but no owners (unverified). Flatpak is not a Tauri bundle target either: it needs its own `flatpak-builder` manifest that extracts the .deb | none: no pkexec inside the sandbox | tray over D-Bus works; autostart through the Background portal | Flathub review would question host access for a security tool |
| Snap (strict) | most fail for the same reasons, through AppArmor confinement | none | works | classic confinement needs Canonical's manual review |

## 2. The rule catalogues

Conventions are those of `docs/RULES.md`: the title states what is checked with a verb, the fail title states the problem, `S.` means `state.sections.`, severity weights and the critical cap are unchanged. "Phase 1" and "Phase 2" give the fix kind in each phase: a settings link names a pane from section 4.5; "how" means a `manual` row whose walk card shows the steps; "in-app (admin)" or "in-app (user)" means a catalogue row in phase 2. Every row's authored explanation, steps and guided strings are written in the build package for that catalogue, with the copy rules of DESIGN-WARMTH and the catalogue tests of `packages/core/test/rules/`.

### 2.1 Windows: TL-WIN-001 to TL-WIN-029

`cisEdition` is pinned to **CIS Microsoft Windows 11 Stand-alone Benchmark v5.0.0** (CIS April 2026 update). Why Stand-alone and not Enterprise (v5.1.0, September 2026): the audience's PCs are not in a domain, and the Stand-alone edition drops the domain profile. Every number below was read on Tenable's audit pages for that edition (`CIS_Microsoft_Windows_11_Stand-alone_v5.0.0_L1`, `_L2`, `_BL`) on 2026-10-19. I did not read the CIS PDF. Microsoft Defender Antivirus has no control in that edition; CIS moved it to the separate CIS Microsoft Defender Antivirus Benchmark v1.0.0 (March 2026), whose numbers I could not see, so the Defender rows cite none.

| id | title | fail title | sev | reads | CIS | pass when | phase 1 | phase 2 |
|---|---|---|---|---|---|---|---|---|
| TL-WIN-001 | Your disk is encrypted | Your disk is not encrypted | critical | S.diskEncryption.systemVolumeEncrypted, state | none: no control says BitLocker is on; the BitLocker policy settings are the BL profile, 18.10.10.x | `state` is `on`. Fail on `off`, `suspended`, `waiting_for_activation`, `decrypting`. Unknown (indeterminate) on `encrypting`, which the walk's watcher sees finish. The explanation says what "waiting for activation" means: Device Encryption encrypted the disk with a clear key and protects nothing until a Microsoft account signs in and backs up the recovery key | link `device_encryption` | link (the recovery key is the OS's flow, as FileVault) |
| TL-WIN-002 | The firewall is on | The firewall is off on some networks | high | S.firewall.profiles | 9.2.1, 9.3.1 | `private` and `public` on; `domain` too when not null | link `firewall` | in-app (admin): `netsh.exe advfirewall set allprofiles state on` |
| TL-WIN-003 | Strangers on public Wi-Fi cannot reach your PC | Public networks can reach your PC | low | S.firewall.profiles.publicInboundBlocked | 9.3.2 | true | link `firewall` | in-app (admin): `netsh.exe advfirewall set publicprofile firewallpolicy blockinbound,allowoutbound` |
| TL-WIN-004 | Windows checks apps before they open | Windows does not check apps before they open | high | S.platformIntegrity.execPolicyEnabled | 18.10.77.2.1 (partial: CIS sets the policy; the rule reads the effective switch) | true: SmartScreen "Check apps and files" on (`Warn` or `Block`), or Smart App Control on (`VerifiedAndReputablePolicyState` 1) | link `app_browser_control` | link |
| TL-WIN-005 | Windows asks before an app makes changes | Apps can change your PC without asking | high | S.platformIntegrity.uacLevel | 2.3.17.6, 2.3.17.2, 2.3.17.7 | `default` or `always`. Fail on `no_dim`, `never_notify`, `off` (2.3.17.7 asks for the secure desktop) | link `uac` | in-app (admin), 3 steps: `reg.exe add` of `EnableLUA` 1, `ConsentPromptBehaviorAdmin` 5, `PromptOnSecureDesktop` 1 under `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System`; side effect `restart` when `EnableLUA` was 0 |
| TL-WIN-006 | Virus protection is on | Virus protection is off | high | S.malwareProtection.engine, realTime | none in SA v5.0.0 | a product registered with Windows Security reports its state as on: Defender with real-time protection, or a third-party antivirus | link `virus_protection` | link (tamper protection blocks programmatic changes, and the only script interface is PowerShell) |
| TL-WIN-007 | Tamper protection is on | Tamper protection is off | medium | S.malwareProtection.tamperProtected | none in SA v5.0.0 | true; n/a when `engine` is `third_party` | link `virus_protection` | link |
| TL-WIN-008 | Virus definitions are up to date | Virus definitions are out of date | medium | S.malwareProtection.signatureAgeDays, signatureUpToDate | none | `signatureUpToDate` true, or `signatureAgeDays` at most 7 | link `software_update` | link |
| TL-WIN-009 | Windows Update is not paused | Windows Update is paused | high | S.updates.pausedUntil | 18.10.94.2.4 (partial: CIS removes the pause button by policy; the rule checks no pause is active) | null, or not after `state.collectedAt` | link `software_update` | link ("Resume updates" is one tap there) |
| TL-WIN-010 | Updates install automatically | Automatic updates are turned off | high | S.updates.automaticCheck, autoInstallOs | 18.10.94.2.1 | `NoAutoUpdate` not 1, and `AUOptions` not 2 (notify only) or unset | how: a policy stops updates; the steps say to ask whoever set up the PC, then where the policy lives | how (the app does not delete a policy someone else set) |
| TL-WIN-011 | Updates were installed in the last 30 days | No update was installed in the last 30 days | medium | S.updates.lastInstallAt | none | within the 720 hours before `state.collectedAt`; unknown (indeterminate) when null | link `software_update` | link |
| TL-WIN-012 | No restart is waiting to finish updates | A restart is waiting to finish updates | medium | S.updates.restartPending | none | false | link `software_update` ("Restart now" is there) | link |
| TL-WIN-013 | Your screen locks within 15 minutes | Your screen does not lock within 15 minutes | medium | S.screenLock.screensaverIdleSeconds | 2.3.7.3 | 1 to 900 (seconds until the PC locks, section 3.2) | link `power_sleep` | in-app (admin): `reg.exe add` of `InactivityTimeoutSecs` 900 (`REG_DWORD`) under the same `Policies\System` key |
| TL-WIN-014 | A password is needed when your PC wakes | Your PC wakes without asking for a password | high | S.screenLock.requirePassword | 18.9.35.6.5, 18.9.35.6.6 | true | link `signin_options` ("If you've been away, when should Windows require you to sign in again?") | link |
| TL-WIN-015 | Your everyday account is not an administrator | Your everyday account is an administrator | low | S.accounts.currentUserIsAdmin, humanAdminCount | none | false | link `users_groups` | link |
| TL-WIN-016 | The Guest account is off | The Guest account is on | medium | S.accounts.guestEnabled | 2.3.1.1 | not true | how (Windows 11 has no Settings page for it) | in-app (admin): `NativeOp::DisableGuestAccount` (section 1, phase 2) |
| TL-WIN-017 | Nobody is signed in automatically | Someone is signed in automatically | high | S.accounts.autoLoginEnabled | 18.5.1 | false | link `user_accounts` (`netplwiz.exe`; unverified: its checkbox hides while "Only allow Windows Hello sign-in" is on) | in-app (admin), 2 steps: `reg.exe add` of `AutoAdminLogon` "0" under `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon`, then `reg.exe delete` of `DefaultPassword` there (exit 1, value absent, tolerated) |
| TL-WIN-018 | Short passwords are not allowed | Short passwords are allowed | info | S.passwordPolicy.minLength | 1.1.4 | at least 14 passes, review otherwise. The explanation says a Microsoft account follows Microsoft's rules, not this policy | how | how |
| TL-WIN-019 | Remote Desktop is off | Remote Desktop is on | high | S.remoteAccess.screenSharing | 18.10.57.3.2.1 (Level 2) | `serviceLoaded` not true and `listeningPort` null; n/a when `host.edition` is `home` (Home cannot be a Remote Desktop host) | link `remote_desktop` | in-app (admin): `reg.exe add` of `fDenyTSConnections` 1 under `HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server` |
| TL-WIN-020 | The OpenSSH server is off | The OpenSSH server is on | high | S.remoteAccess.ssh | 5.12 | `serviceLoaded` not true and `listeningPort` null; pass when the service is not installed | link `optional_features` | in-app (admin), 2 steps: `sc.exe config sshd start= disabled`, `sc.exe stop sshd` (exit 1062, not started, tolerated) |
| TL-WIN-021 | No remote-control program is installed | A remote-control program is installed | info | S.remoteAccess.remoteControlApps | none (ATT&CK T1219, Remote Access Software) | empty passes, review otherwise. The explanation names the scam: "someone on the phone asks you to install it" | link `installed_apps` | link |
| TL-WIN-022 | Nearby sharing is off or for your devices only | Nearby sharing is open to everyone nearby | medium | S.remoteAccess.nearbySharing | none | not `everyone` | link `nearby_sharing` | link |
| TL-WIN-023 | No folder is shared from this PC | Folders are shared from this PC | info | S.fileSharing.shares | 2.3.10.11 (partial: CIS checks anonymous shares; the rule lists every non-special share, because share permissions need admin to read) | empty passes, review otherwise | link `network_advanced` (then "Advanced sharing settings"; Windows has no URI for that page) | link |
| TL-WIN-024 | No program is set to start in the background | Some programs start in the background on their own | info | S.persistence.items | none | empty passes, review otherwise | how | how (phase 3 adds the watch's stop actions) |
| TL-WIN-025 | No app opens when you sign in | Some apps open when you sign in | info | S.loginItems.count | none | 0 passes, review otherwise | link `login_items` | link |
| TL-WIN-026 | Secure Boot is on | Secure Boot is off | medium | S.platformIntegrity.secureBoot | 18.9.5.2 (partial: CIS asks virtualisation-based security to require Secure Boot; the rule reads whether the firmware has it on) | true; n/a when null (no UEFI firmware) | how (firmware setup) | how |
| TL-WIN-027 | Browser extensions are limited to the sites they need | A browser extension can read every website | low | S.browsers.installed[].extensions[].broadHostAccess | none | as TL-MAC-028 | how | how |
| TL-WIN-028 | Your SSH keys have a passphrase | An SSH key has no passphrase | high | S.ssh.keys[].encrypted | none | as TL-MAC-029; n/a when there are no keys | how | how (`fix/pty.rs` is Unix-only; a ConPTY driver is not planned) |
| TL-WIN-029 | No password or key is stored in a plain-text config file | A password or key is stored in a plain-text config file | high | S.dotfiles.hits | none | empty | how | how |

Left out of the Windows catalogue, with the reason:

- Windows Hello enrolment: the only record is under `C:\Windows\ServiceProfiles\LocalService\AppData\Local\Microsoft\Ngc`, which a standard user cannot read, and I found no documented user-level API that says whether a PIN or face is enrolled. TL-WIN-018 covers the password policy instead.
- Listening programs (the TL-MAC-018 analogue): a clean Windows 11 listens on 135, 139, 445, 5040, 7680 and a range from 49664 on. The rule needs an allow-list measured on real machines first. The `listeners` section is still collected in phase 1, because TL-WIN-019 and 020 read ports 3389 and 22 from it.
- Remote Assistance (CIS 18.9.37.2): a session needs the person's own invitation, so the risk is low and the row would add noise. The watch reads it in phase 3.
- Microsoft Store auto-update (CIS 18.10.66.2): low value, and the Store's own page has no stable URI I could verify.
- The SSH folder's permissions (TL-MAC-030): NTFS ACLs, not modes. OpenSSH for Windows already refuses a key whose ACL is too open.
- Start-up entries that point at a missing file (TL-MAC-024): common leftovers of uninstalled apps on Windows, so the row would fail on most PCs with little risk behind it.
- Backups: Windows Backup, File History and OneDrive folder backup have no single read path I could confirm. `backup` is `not_supported_on_os` until a later pass.

### 2.2 Linux: TL-LNX-001 to TL-LNX-028

`cisEdition` is pinned to **CIS Ubuntu Linux 24.04 LTS Benchmark v2.0.0** (CIS June 2026 update). Every number below was read on Tenable's audit pages for that edition (`CIS_Ubuntu_Linux_24.04_LTS_v2.0.0_L1_Workstation` and the other three) on 2026-10-19; I did not read the CIS PDF. v2.0.0 renumbered much of v1.0.0 (for example the screen lock was 1.7.4 and 1.7.5, and the firewall section was 4.2.x), and the public tools (ansible-lockdown, Canonical's USG, ComplianceAsCode) still target v1.0.0, so a number from those tools must not be copied here. CIS publishes no current Fedora benchmark: the Fedora 28 edition is archived, and ComplianceAsCode's Fedora 40 profile is a draft CIS never released. The nearest published editions are CIS Red Hat Enterprise Linux 9 v3.0.0 and RHEL 10 v1.0.1. The catalogue cites the Ubuntu edition for both distros, and a rule's `partial:` note says where Fedora differs.

| id | title | fail title | sev | reads | CIS | pass when | phase 1 | phase 2 |
|---|---|---|---|---|---|---|---|---|
| TL-LNX-001 | Your disk is encrypted | Your disk is not encrypted | critical | S.diskEncryption.systemVolumeEncrypted | none in either edition | the root filesystem sits on a dm-crypt LUKS device (section 3.3). Unknown (indeterminate) when `/` is on a stack the walk cannot classify, such as ZFS | how: back up, reinstall, choose "Encrypt the new installation" (effort `half_day`, new) | how (no distro encrypts a running system in place) |
| TL-LNX-002 | The firewall is on | The firewall is off | medium | S.firewall.enabled, tool | 4.1.1, 4.1.2 (partial: CIS names `ufw`; `firewalld` passes too) | `ufw` enabled and its service active, or `firewalld` active. Unknown (indeterminate) when neither is active but `nftables.service` is, since reading the rules needs root | how on GNOME (it has no firewall page); link `firewall` on KDE | in-app (admin): `/usr/sbin/ufw --force enable` on Ubuntu |
| TL-LNX-003 | Your computer refuses connections you did not ask for | Your computer accepts new connections by default | low | S.firewall.inboundDefaultBlock | 4.1.3 | true; n/a under `firewalld` (section 2.3) | how | in-app (admin): `/usr/sbin/ufw default deny incoming` |
| TL-LNX-004 | System protection (AppArmor or SELinux) is on | System protection (AppArmor or SELinux) is off | high | S.platformIntegrity.systemProtectionEnabled, macPolicy | 1.3.1.2 (partial: AppArmor; SELinux enforcing passes on Fedora) | true | how | how (a kernel command line change) |
| TL-LNX-005 | Secure Boot is on | Secure Boot is off | low | S.platformIntegrity.secureBoot | none | true; n/a when null (no UEFI firmware) | how (firmware setup) | how |
| TL-LNX-006 | Security updates install automatically | Security updates do not install automatically | high | S.updates.autoInstallSecurityResponses | none: 1.2.2.1 asks that updates are installed, not how | Ubuntu: `unattended-upgrades` installed, `APT::Periodic::Unattended-Upgrade "1"`, `apt-daily-upgrade.timer` enabled. Fedora: a dnf automatic timer enabled with `apply_updates = yes`. A default Fedora Workstation fails: it downloads updates and asks for a restart to apply them, which the explanation says | how | in-app (admin) on Ubuntu, 2 steps: `WriteFixedFile` of `/etc/apt/apt.conf.d/20auto-upgrades`, then `/usr/bin/systemctl enable --now apt-daily.timer apt-daily-upgrade.timer`. Stays "how" when the package is missing (installing packages is out of scope) and on Fedora until its pass |
| TL-LNX-007 | Updates are checked and downloaded automatically | Updates are not checked or downloaded automatically | medium | S.updates.automaticCheck, automaticDownload | none | Ubuntu: `APT::Periodic::Update-Package-Lists "1"` and `apt-daily.timer` enabled. Fedora: GNOME Software's `download-updates` true | link `software_update` | link (on Ubuntu TL-LNX-006's file also sets it) |
| TL-LNX-008 | No security update is waiting | A security update is waiting | high | S.updates.pendingSecurityCount | 1.2.2.1 | 0; n/a when null (no local count on Fedora, section 3.3) | link `software_update` | link |
| TL-LNX-009 | No restart is waiting to finish updates | A restart is waiting to finish updates | medium | S.updates.restartPending | none | false; n/a when null | how | how |
| TL-LNX-010 | Your screen locks within 15 minutes | Your screen does not lock within 15 minutes | medium | S.screenLock.screensaverIdleSeconds, requirePassword | 1.7.3 (partial: CIS also locks the keys against change) | `requirePassword` and 1 to 900 | link `lock_screen` | in-app (user): `/usr/bin/gsettings set org.gnome.desktop.session idle-delay 900` on GNOME; link on KDE |
| TL-LNX-011 | A password is needed right after the screen locks | A password is not needed right after the screen locks | high | S.screenLock.requirePassword, delaySeconds | 1.7.3 | `requirePassword` and `delaySeconds` at most 5 | link `lock_screen` | in-app (user), 2 steps: `gsettings set org.gnome.desktop.screensaver lock-enabled true`, then `lock-delay 0`, on GNOME; link on KDE |
| TL-LNX-012 | Nobody is logged in automatically | Someone is logged in automatically | high | S.accounts.autoLoginEnabled | none in either edition | false | link `users_groups` | link (the GNOME Users panel asks for the password itself) |
| TL-LNX-013 | Guest sessions are off | Guest sessions are on | medium | S.accounts.guestEnabled | none | not true; n/a unless the display manager is LightDM | how | how |
| TL-LNX-014 | Your everyday account is not an administrator | Your everyday account is an administrator | low | S.accounts.currentUserIsAdmin, humanAdminCount | none | false (not in `sudo` on Ubuntu or `wheel` on Fedora). The first account on both distros is an administrator, so this fails on most machines, as TL-MAC-014 does | link `users_groups` | link |
| TL-LNX-015 | Short passwords are not allowed | Short passwords are allowed | info | S.passwordPolicy.minLength | 5.3.3.2.2 | at least 14 passes, review otherwise | how | how |
| TL-LNX-016 | Remote login (SSH) is off | Remote login (SSH) is on | high | S.remoteAccess.ssh | none: 5.1.x configures `sshd` and never turns it off | not enabled, not active and `listeningPort` null; pass when the server is not installed | how | in-app (admin): `/usr/bin/systemctl disable --now ssh.socket ssh.service` on Ubuntu, `sshd.service` on Fedora |
| TL-LNX-017 | Screen sharing is off | Your screen can be seen or controlled from the network | high | S.remoteAccess.screenSharing | none | GNOME Remote Desktop (RDP and VNC) off, `xrdp` not active, ports 3389 and 5900 null | link `remote_desktop` | in-app (user) for the desktop's own sharing, 2 steps: `gsettings set org.gnome.desktop.remote-desktop.rdp enable false`, `systemctl --user disable --now gnome-remote-desktop.service`; system-wide remote login stays a link |
| TL-LNX-018 | No remote-control program is installed | A remote-control program is installed | info | S.remoteAccess.remoteControlApps | none (ATT&CK T1219) | empty passes, review otherwise | how | how |
| TL-LNX-019 | No shared folder is open to guests | A shared folder is open to guests | high | S.fileSharing.enabled, shares[].guestAccess | 2.1.17 (partial: CIS asks that Samba is not in use; the rule fails on guest access only, as TL-MAC-022 does) | `enabled` false, or every share's `guestAccess` false | how | how (editing `smb.conf` is not a fixed line) |
| TL-LNX-020 | No program is listening for connections from the network | A program is listening for connections from the network | medium | S.listeners.entries, processNamesComplete | 2.1.4 | no TCP listener bound beyond loopback, after the ports TL-LNX-016, 017 and 019 own (22, 3389, 5900, 445) and an allow-list measured on the real-machine pass (a fresh Ubuntu Desktop listens on loopback only, unverified) | how | how |
| TL-LNX-021 | No program is set to start in the background | Some programs start in the background on their own | info | S.persistence.items | none | empty passes, review otherwise | how | how |
| TL-LNX-022 | No background program points at a missing file | A background program points at a missing file | medium | S.persistence.items[].programExists | none | no item false | how | how |
| TL-LNX-023 | No app opens at login | Some apps open at login | info | S.loginItems.count | none | 0 passes, review otherwise | how (GNOME Settings has no page for it) | how |
| TL-LNX-024 | Nothing is loaded into every program you open | Something is loaded into every program you open | medium | S.platformIntegrity.preload | none (ATT&CK T1574.006) | `fileSet` and `envSet` false | how | how |
| TL-LNX-025 | Browser extensions are limited to the sites they need | A browser extension can read every website | low | S.browsers.installed[].extensions[].broadHostAccess | none | as TL-MAC-028 | how | how |
| TL-LNX-026 | Your SSH keys have a passphrase | An SSH key has no passphrase | high | S.ssh.keys[].encrypted | none | as TL-MAC-029 | how | in-app (user): `ssh-keygen -p` on the existing pty driver, as TL-MAC-029 |
| TL-LNX-027 | Your SSH folder is private | Your SSH folder is not private | medium | S.ssh.dirMode, keys[].mode | none | as TL-MAC-030 | how | in-app (user): `chmod` as TL-MAC-030 |
| TL-LNX-028 | No password or key is stored in a plain-text config file | A password or key is stored in a plain-text config file | high | S.dotfiles.hits | none | as TL-MAC-031 | how | how |

### 2.3 What has no rule, and why

- Malware protection on Linux: none is built in (decision 16). "What did you check?" lists it under "What I can't see".
- Fedora's default firewall zone: Fedora Workstation's default zone, `FedoraWorkstation`, opens ports 1025 to 65535 to incoming TCP and UDP (Fedora's firewalld guide, read in a search excerpt because the page did not load). TL-LNX-003 is n/a under `firewalld` in phase 1, because judging a zone means reading its XML and its overrides under `/etc/firewalld/zones`. The Fedora pass decides whether a zone rule is worth it.
- Kernel and package integrity (CIS 6.3.1 and 6.3.2, AIDE): a server control with a daily job and no meaning to a non-technical person.
- Backups on both OSes: no single read path; `backup` stays `not_supported_on_os`.
- The Windows rows of section 2.1's list.

### 2.4 Severity choices that differ from macOS

- TL-WIN-006 (antivirus off) is high, where TL-MAC-006 (XProtect missing) is medium. Why: on Windows the antivirus is the main defence against downloaded malware, and switching it off is a step people are talked into by scams and by "game booster" tools; XProtect cannot be switched off by the person at all.
- TL-LNX-002 (firewall) is medium, where TL-MAC-002 and TL-WIN-002 are high. Why: `ufw` ships switched off on Ubuntu Desktop (`/etc/ufw/ufw.conf` ships with `ENABLED=no`, and the 24.04 man page says ufw is disabled on install), and a fresh Ubuntu Desktop has no program listening beyond loopback, so the firewall guards less by default. High would put every fresh Ubuntu at "fair" or worse for a setting Canonical leaves off on purpose. The rule still fails and still says why it matters on café Wi-Fi.

## 3. The collectors

### 3.1 Module layout

```
apps/desktop/src-tauri/src/collect/
  mod.rs          dispatch gains a windows and a linux arm beside macos, each cfg-gated;
                  Fail::io and is_permission_error test io::ErrorKind::PermissionDenied (portable)
  macos/          unchanged, except ssh.rs, dotfiles.rs and browsers.rs re-export what moved to portable/
  portable/       new, compiled on every OS
    ssh.rs        classify_key and scan_keys, moved from macos/ssh.rs
    dotfiles.rs   the RegexSet and the line scan, moved from macos/dotfiles.rs; the file list is per OS
    browsers.rs   Chrome-family manifest and Preferences parsing, Firefox profiles.ini and extensions.json,
                  moved from macos/browsers.rs; the profile roots are per OS
  windows/        new; mod.rs and every section file compiled on every OS
    mod.rs        #[cfg(windows)] collect_one; values.rs: plain value types (RegValue, WmiRow) that parsers take
    host.rs disk_encryption.rs firewall.rs platform_integrity.rs malware_protection.rs updates.rs
    screen_lock.rs accounts.rs password_policy.rs listeners.rs remote_access.rs file_sharing.rs
    persistence.rs login_items.rs browsers.rs ssh.rs dotfiles.rs
                  each: pub fn parse_* / decide_* on plain values (every OS, unit-tested here)
                        #[cfg(windows)] pub fn collect(cancel) -> Section<T>
    api/          #[cfg(windows)] only: registry.rs (winreg, KEY_READ), wmi.rs (fixed WQL), com.rs
                  (INetFwPolicy2, IShellItem2, ITaskService, IAutomaticUpdates2, IWSCProductList), net.rs
                  (NetShareEnum, NetUser*, NetLocalGroupGetMembers), iphlp.rs, scm.rs, power.rs, token.rs
  linux/          new; same pattern
    mod.rs        #[cfg(target_os = "linux")] collect_one
    distro.rs     Ubuntu | Fedora | Other from /etc/os-release ID and ID_LIKE; the unit-name and path table
    <section>.rs  pub fn parse_*(text: &str) (every OS) + #[cfg(target_os = "linux")] pub fn collect
apps/desktop/src-tauri/tests/fixtures/windows/   typed value tables captured on real machines, as JSON
apps/desktop/src-tauri/tests/fixtures/linux/     /proc/net/tcp, smb.conf, custom.conf, ufw.conf, 20auto-upgrades,
                                                 gsettings output, apt-check output, kscreenlockerrc, unit files,
                                                 os-release, mountinfo, captured on real machines
```

Why this shape: the parsers are where the bugs are, and they must run in `cargo test` on this Mac. A parser never takes a `windows` crate type, so the `windows`, `winreg` and `wmi` crates stay under `[target.'cfg(windows)'.dependencies]` and the API layer stays thin. The moves into `portable/` keep the macOS call sites and tests as they are through `pub use`.

### 3.2 Windows sources, per section

No program runs (decision 2). Every registry key is opened with `KEY_READ`. Every WQL string is a literal. "User" means a standard user can read it without elevation; "unverified" means I found no primary source that says so, and the real-machine pass must confirm it as a standard user. A read that fails with access denied is `needs_admin`.

| Section | Source | Privilege |
|---|---|---|
| host | `RtlGetVersion` for the version and build; `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion` `EditionID` (`Core` is Home) into `host.edition` | user |
| diskEncryption | the Shell property `System.Volume.BitLockerProtection` on the system drive through `IShellItem2::GetProperty`; values 1 on, 2 off, 3 encrypting, 4 decrypting, 5 suspended, 6 on and locked, 8 waiting for activation (an empirical mapping, used by `windows_exporter`; Microsoft does not document it). `Win32_EncryptableVolume` and `manage-bde` need admin and are not used | user (verified for an interactive user; empty under a service account) |
| firewall | COM `INetFwPolicy2`: `get_FirewallEnabled` and `get_DefaultInboundAction` for the private, public and domain profiles; the effective state, policy included | user (unverified; `netsh advfirewall show allprofiles` works unelevated, which suggests the same) |
| platformIntegrity | SmartScreen: `HKLM\SOFTWARE\Policies\Microsoft\Windows\System` `EnableSmartScreen` and `ShellSmartScreenLevel`, else `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer` `SmartScreenEnabled` (`Warn` or `Off`, unverified). Smart App Control: `HKLM\SYSTEM\CurrentControlSet\Control\CI\Policy` `VerifiedAndReputablePolicyState` (0 off, 1 on, 2 evaluation). UAC: `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System` `EnableLUA`, `ConsentPromptBehaviorAdmin`, `PromptOnSecureDesktop`, folded by `parse::uac_level` (always (2,1), default (5,1), no dim (5,0), never (0,0); `EnableLUA` 0 is `off`). Secure Boot: `HKLM\SYSTEM\CurrentControlSet\Control\SecureBoot\State` `UEFISecureBootEnabled`, absent on BIOS firmware | user (Secure Boot key unverified; `Confirm-SecureBootUEFI` and `GetFirmwareEnvironmentVariable` need privilege and are not used) |
| malwareProtection | `IWSCProductList` (`wscapi`) for `WSC_SECURITY_PROVIDER_ANTIVIRUS`: per product, its state (on, off, snoozed, expired) and signature status; Defender's own WMI class `root\Microsoft\Windows\Defender` `MSFT_MpComputerStatus` for `IsTamperProtected`, `AntivirusSignatureAge` (65535 means never updated) and `AMRunningMode` (passive when another product is active). The product display name is display-only. `root\SecurityCenter2` `productState` is not used: its bit layout is undocumented | unverified for both; a denial reads `needs_admin` and the three Defender rows are `unknown` |
| updates | `HKLM\SOFTWARE\Microsoft\WindowsUpdate\UX\Settings` `PauseUpdatesExpiryTime` (unverified, from community sources); `HKLM\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU` `NoAutoUpdate` and `AUOptions`; the volatile key `HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired` (present means a restart is waiting); COM `IAutomaticUpdates2::get_Results` for `LastSearchSuccessDate` and `LastInstallationSuccessDate`. `IUpdateSearcher::Search` is never called: it contacts Microsoft and can take minutes, and the check-up opens no connection | user (the COM read unverified) |
| screenLock | `InactivityTimeoutSecs` (same `Policies\System` key); the active power scheme through `PowerGetActiveScheme` and `PowerReadACValueIndex` / `PowerReadDCValueIndex` for the sleep timeout and "require a password on wakeup" (the CONSOLELOCK setting); `HKCU\Control Panel\Desktop` `ScreenSaveActive`, `ScreenSaverIsSecure`, `ScreenSaveTimeOut`. `parse::seconds_to_lock` takes the smallest of: the inactivity limit; the screen saver's timeout when it is secure; the sleep timeout when a password is needed on wake. `requirePassword` is the wake setting. `delaySeconds` is null | user |
| accounts | `GetTokenInformation(TokenElevationType)` and `CheckTokenMembership` on the linked token against `S-1-5-32-544`; `NetLocalGroupGetMembers` level 0 on that group (its name from `LookupAccountSidW`), counting enabled local and Microsoft accounts; the Guest account by RID 501, name from `LookupAccountSidW`, flags from `NetUserGetInfo` level 1; `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon` `AutoAdminLogon`. `DefaultPassword` is never opened, not even for its size | user (Net* verified for authenticated users on a workstation) |
| passwordPolicy | `NetUserModalsGet` level 0 (`usrmod0_min_passwd_len`) and level 3 (`usrmod3_lockout_threshold`) | user (verified) |
| listeners | `GetExtendedTcpTable` with `TCP_TABLE_OWNER_PID_LISTENER`, IPv4 and IPv6; names from `QueryFullProcessImageNameW` with `PROCESS_QUERY_LIMITED_INFORMATION`, file name only. A process it cannot open makes `processNamesComplete` false | user (unverified, no privilege documented) |
| remoteAccess | RDP: `fDenyTSConnections` under `HKLM\SYSTEM\CurrentControlSet\Control\Terminal Server` and the policy key, port 3389. OpenSSH server: the SCM (`OpenSCManagerW` with `SC_MANAGER_CONNECT`, `OpenServiceW` with `SERVICE_QUERY_STATUS \| SERVICE_QUERY_CONFIG`) on `sshd`, port 22. Nearby sharing: `HKCU\Software\Microsoft\Windows\CurrentVersion\CDP` `NearShareChannelUserAuthzPolicy` (0 off, 1 my devices, 2 everyone; unverified). Remote-control programs: services from a fixed name list (`AnyDesk`, `TeamViewer`, `RustDesk`, the `ScreenConnect Client (` prefix, `Splashtop`) and the Run entries of the same products | user (SCM query verified) |
| fileSharing | `NetShareEnum` level 1: names and types; a share counts when it is a disk share without `STYPE_SPECIAL` (so `C$`, `ADMIN$`, `IPC$` and `print$` drop out). Paths and permissions need level 2 or 502, so `Share.path` holds the share name and `FileSharing.permissionsRead` is false | user (verified) |
| persistence | Services: `HKLM\SYSTEM\CurrentControlSet\Services\*` with `Start` 2 (automatic) and `Type` 0x10 or 0x20, the first token of `ImagePath`, outside the Windows folder. Scheduled tasks: Task Scheduler 2.0 (`ITaskService`) from the root folder down, skipping `\Microsoft\`, tasks with a boot or logon trigger, the first exec action's `Path` only (never its `Arguments`). Tasks the person cannot read are invisible, which the evidence says | user |
| loginItems | the Run keys under `HKCU` and `HKLM` (and `HKLM\SOFTWARE\WOW6432Node`), the user and common Startup folders; an entry is off when its value under `...\Explorer\StartupApproved\Run` (or `StartupFolder`) starts with byte 03 (02 is on; unverified, community sources). Names are value names and shortcut names, display-only. `parse::program_of_command_line` keeps the program path of a Run value and drops its arguments | user |
| browsers | `%LOCALAPPDATA%\Google\Chrome\User Data`, `%LOCALAPPDATA%\Microsoft\Edge\User Data`, `%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data`, `%APPDATA%\Mozilla\Firefox`; the portable parsers. Arc for Windows is not read in phase 1 (its profile path is unverified) | user |
| ssh | `%USERPROFILE%\.ssh`, the portable scan; `mode` null | user |
| dotfiles | `%USERPROFILE%\` plus `.npmrc`, `.netrc`, `_netrc`, `.aws\credentials`, `.docker\config.json`, `.env`, `.bashrc` and `.profile` (Git Bash). A file whose directory entry carries `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` or `FILE_ATTRIBUTE_OFFLINE` is listed as unreadable and never opened, because opening it downloads a OneDrive placeholder. The PowerShell profile is not read: it lives under Documents | user |
| backup | `not_supported_on_os` | |

### 3.3 Linux sources, per section

Settings on Linux are files. The collectors open a fixed list of system configuration files and keep only named keys (section 6.3). "User" means any local account can read it. Unit and path names differ by distro through `linux/distro.rs`.

| Section | Source | Privilege |
|---|---|---|
| host | `/etc/os-release` (`ID`, `ID_LIKE`, `VERSION_ID`), `uname(2)`; `host.desktop` from `XDG_CURRENT_DESKTOP` read once at start, folded to `gnome`, `kde` or `other` | user |
| diskEncryption | `/proc/self/mountinfo` for the device of `/`, then `/sys/dev/block/<major>:<minor>`, walking `slaves/` down and reading each `dm/uuid` (`CRYPT-LUKS1-` or `CRYPT-LUKS2-` prefix means LUKS). No program runs; `lsblk -J` would read the same sysfs and udev data and is not needed. A ZFS root (Ubuntu's installer offers ZFS with encryption; how it encrypts is unverified) is unknown (indeterminate) | user |
| firewall | `/etc/ufw/ufw.conf` `ENABLED`, `/etc/default/ufw` `DEFAULT_INPUT_POLICY`, `systemctl is-active ufw.service`; `systemctl is-active firewalld.service` and `nftables.service`. `ufw status` and `nft list ruleset` are never run: both need root (`ufw status` refuses any uid but 0; `nft list ruleset` needs `CAP_NET_ADMIN`). `ENABLED=` is what `ufw enable` and `ufw disable` write and what boot reads, so it is the setting, not proof of live rules, which need root to read. Both files are world-readable as packaged (unverified on an installed system). `firewall-cmd --state` would work unprivileged too (its info action allows anyone), but `systemctl is-active` is enough and keeps the allow-list short | user |
| platformIntegrity | AppArmor `/sys/module/apparmor/parameters/enabled` (`Y`); SELinux `/sys/fs/selinux/enforce` (`1`); Secure Boot from `/sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c` (four attribute bytes, then the value byte), null when `/sys/firmware/efi` is absent; `preload`: whether `/etc/ld.so.preload` exists, and whether `LD_PRELOAD` is set in the app's own environment (the running session, as TL-MAC-036 reads `launchctl getenv`) (efivarfs files are mode 0644; the AppArmor parameter is 0444 and prints `Y` or `N`; `enforce` is world-readable where the SELinux policy allows it, which Fedora's default is expected to (unverified); `/sys/kernel/security/apparmor/profiles` needs root and is not read) | user |
| malwareProtection | `not_supported_on_os` (decision 16) | |
| updates | Ubuntu: `/etc/apt/apt.conf.d/20auto-upgrades` (two keys), `/usr/bin/unattended-upgrade` exists, `systemctl is-enabled apt-daily.timer` and `apt-daily-upgrade.timer`, `/usr/lib/update-notifier/apt-check` (two counts, total and security, from the local apt cache), `/var/run/reboot-required` exists. Fedora: the dnf automatic timer's `is-enabled`, `/etc/dnf/automatic.conf` `apply_updates`, `gsettings get org.gnome.software download-updates`; `pendingSecurityCount` and `restartPending` null. `apt-check` writes `<upgrades>;<security>` to stderr from the local apt cache, never refreshes it and has no root check. `/var/run/reboot-required` is written by `update-notifier-common`'s kernel hook (that a kernel update creates it is unverified). On Fedora, `dnf5-automatic.timer` comes from `dnf5-plugin-automatic`, its defaults download and do not apply, and `dnf check-upgrade -C` (exit 100 when updates wait) reads a cache that PackageKit, not dnf, keeps fresh on Workstation, so it is not used. | user |
| screenLock | GNOME: `gsettings get` of `org.gnome.desktop.session idle-delay`, `org.gnome.desktop.screensaver lock-enabled` and `lock-delay`. KDE: `~/.config/kscreenlockerrc` `[Daemon]` `Autolock`, `Timeout` (minutes), `LockOnResume`, `LockGrace` (seconds), with Plasma's defaults when absent. Any other desktop: `tool_missing` . GNOME's defaults, the same on GNOME 46 and 48: `idle-delay` 300, `lock-enabled` true, `lock-delay` 0. KDE's: `Autolock` true, `Timeout` 5, `LockOnResume` true, `LockGrace` 5. `gsettings get` reads the dconf database file and needs the session bus only to write (unverified without a bus); distro overrides of the defaults were not checked | user |
| accounts | `/etc/group` (`sudo` on Ubuntu, `wheel` on Fedora) and `/etc/passwd` (UID 1000 to 59999 with a login shell); the current user from `getuid()` and `getpwuid_r`, compared and discarded. Auto-login: `/etc/gdm3/custom.conf` (Ubuntu) or `/etc/gdm/custom.conf` (Fedora) `[daemon]` `AutomaticLoginEnable`, `TimedLoginEnable` (unverified); `/etc/sddm.conf` and `/etc/sddm.conf.d/*.conf` `[Autologin]` `User`; `/etc/lightdm/lightdm.conf` and `lightdm.conf.d/*.conf` `autologin-user`. Guest: LightDM `allow-guest` . LightDM's `allow-guest` defaults to true when commented out, but a guest session needs a guest-account script that current Ubuntu flavours no longer ship (unverified), so only an explicit `allow-guest=true` counts. GDM has no guest session. SDDM reads `/usr/lib/sddm/sddm.conf.d`, then `/etc/sddm.conf.d`, then `/etc/sddm.conf`, and the collector reads them in that order | user |
| passwordPolicy | `/etc/security/pwquality.conf` and `pwquality.conf.d/*.conf` `minlen`; `/etc/security/faillock.conf` `deny` | user |
| listeners | `/proc/net/tcp` and `/proc/net/tcp6`, state `0A`; a socket's owner only through `/proc/<pid>/fd` of the person's own processes, its name from `/proc/<pid>/comm`; root daemons stay nameless, so `processNamesComplete` is false on most machines | user |
| remoteAccess | SSH: `systemctl is-enabled` and `is-active` on `ssh.socket` and `ssh.service` (Ubuntu) or `sshd.service` (Fedora), port 22 (Ubuntu starts the server through `ssh.socket` since 22.10, and a 24.04 desktop install has no `openssh-server`; Fedora Workstation ships `sshd.service` disabled, unverified). Screen sharing: `gsettings get org.gnome.desktop.remote-desktop.rdp enable` and `org.gnome.desktop.remote-desktop.vnc enable`, `systemctl --user is-active gnome-remote-desktop.service`, `systemctl is-active gnome-remote-desktop.service` (the system-wide remote login), `xrdp.service`, ports 3389 and 5900. Remote-control programs: `anydesk.service`, `teamviewerd.service`, `rustdesk.service` and autostart entries of the same names | user |
| fileSharing | `systemctl is-active smbd.service` (Ubuntu) or `smb.service` (Fedora), port 445; `/etc/samba/smb.conf` share sections: `path`, `guest ok`, `public` (an `include` line is not followed and makes the section unknown); `/var/lib/samba/usershares/*` `guest_ok` when readable (it needs the `sambashare` group; otherwise that part reads `permission_denied` and the rule is unknown) | user |
| persistence | unit files under `~/.config/systemd/user`, `/etc/systemd/user` and `/etc/systemd/system` that are regular files (a symlink into `/usr/lib/systemd` is a distro unit) and are enabled through a `*.wants` link; `ExecStart=`'s first token only | user |
| loginItems | `~/.config/autostart/*.desktop`: `Hidden`, `X-GNOME-Autostart-enabled`, `Name` (display-only). `/etc/xdg/autostart` is the distro's and is left to the watch's digest | user |
| browsers | `~/.config/google-chrome`, `~/.config/chromium`, `~/.config/BraveSoftware/Brave-Browser`, `~/.config/microsoft-edge`, `~/.mozilla/firefox`, and the snap and Flatpak locations : `~/snap/firefox/common/.mozilla/firefox` (unverified), `~/snap/chromium/common/chromium` and the older `~/snap/chromium/current/.config/chromium`, `~/.var/app/org.mozilla.firefox/.mozilla/firefox` and `~/.var/app/com.google.Chrome/config/google-chrome` (both unverified), and `~/.config/mozilla/firefox`, where Firefox 147 and later put new profiles when `~/.mozilla` is absent (unverified) | user |
| ssh | `~/.ssh`, the portable scan, with modes | user |
| dotfiles | the macOS list (`~/.zshrc ~/.bashrc ~/.zprofile ~/.profile ~/.env ~/.npmrc ~/.netrc ~/.aws/credentials ~/.docker/config.json`) plus `~/.bash_profile` | user |
| backup | `not_supported_on_os` | |

### 3.4 The exec allow-list per OS

`exec::Bin` stays one enum. Every variant gets a `cfg(target_os = ...)` attribute, so a build holds only its own OS's programs: a Linux collector cannot name `defaults`, and a macOS collector cannot name `systemctl`. The macOS variants and paths do not change; the diff on macOS is the attributes. The two tests in `collect/mod.rs` that name `Bin::Fdesetup` and `Bin::Netstat` move under `cfg(target_os = "macos")`.

macOS: the 28 rows of SECURITY-MODEL Boundary 1, unchanged.

Windows, phase 1: none. Phase 2 adds `FixBin` rows for the helper only (`reg.exe`, `netsh.exe`, `sc.exe` under the System32 folder), and the pane launcher's two programs (section 4.5).

Linux, phase 1:

| Bin | Path | Arguments, every one a literal from a compiled table |
|---|---|---|
| Systemctl | `/usr/bin/systemctl` | `is-enabled <unit>`, `is-active <unit>`, `--user is-enabled <unit>`, `--user is-active <unit>`; `<unit>` from `LINUX_UNITS`: `ssh.socket`, `ssh.service`, `sshd.service`, `ufw.service`, `firewalld.service`, `nftables.service`, `smbd.service`, `smb.service`, `apt-daily.timer`, `apt-daily-upgrade.timer`, the Fedora automatic timer, `gnome-remote-desktop.service`, `xrdp.service`, `anydesk.service`, `teamviewerd.service`, `rustdesk.service` |
| Gsettings | `/usr/bin/gsettings` | `get <schema> <key>` for six pairs: `org.gnome.desktop.session idle-delay`, `org.gnome.desktop.screensaver lock-enabled`, `org.gnome.desktop.screensaver lock-delay`, `org.gnome.desktop.remote-desktop.rdp enable`, `org.gnome.desktop.remote-desktop.vnc enable`, `org.gnome.software download-updates` |
| AptCheck | `/usr/lib/update-notifier/apt-check` | none (Ubuntu only; a Python script run by its shebang, as the ARDAgent `kickstart` is a Perl script on macOS); 15 s timeout |

A test pins every literal to `^[A-Za-z0-9._@-]+$`, and pins each unit name to the distro table.

### 3.5 How a command runs, per OS

- Linux: as on macOS (`Command::new(path)`, explicit args, `env_clear()`, `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `LANG=C`, stdin null, 1 MiB cap, 5 s, the cancel flag). Two programs need more, from a closed per-`Bin` table and never from the app's own environment: `gsettings` gets `HOME` (from `getpwuid_r`) so it finds the user's dconf database; `systemctl --user` gets `XDG_RUNTIME_DIR=/run/user/<uid>` and `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/<uid>/bus` from `getuid()`.
- Windows (the pane launcher in phase 1, the helper's steps in phase 2): `env_clear()`, then `SystemRoot` and `windir` from `GetWindowsDirectoryW` and `PATH` from `GetSystemDirectoryW`, never from the app's environment; `CREATE_NO_WINDOW` (0x08000000) through `CommandExt::creation_flags`. Why `SystemRoot`: without it system DLLs fail to load, and Winsock fails with `WSAEPROVIDERFAILEDINIT`.

### 3.6 Freshness, unavailable reasons and reads that need privilege

No new `UnavailableReason`. A Win32 `ERROR_ACCESS_DENIED`, `E_ACCESSDENIED` or `WBEM_E_ACCESS_DENIED`, and a Unix `EACCES` on a read known to need root, become `needs_admin`; any other denial `permission_denied`; a missing WMI namespace, COM class, file or program `tool_missing`; a value outside its known set `parse_error`. `detail` stays a label our code writes ("wmi: MSFT_MpComputerStatus", "file: ufw.conf"), never output. The 60 s budget, one thread per section, the cancel flag and `collect::guarded` are the same code.

Reads that need administrator or root rights, and what phase 1 does instead:

- Windows: `Win32_EncryptableVolume` and `manage-bde` (avoided: the Shell property); `Confirm-SecureBootUEFI` and firmware variables (avoided: the registry key); `NetShareEnum` levels 2 and 502, the share paths and permissions (not read: TL-WIN-023 lists shares only); tasks an administrator created (invisible to the person; the evidence says the list may be incomplete); the Security event log (no rule; no watch probe); the Windows Hello store (no rule); Defender's WMI class and the Security Center list, if the real-machine pass shows they need admin (then `needs_admin`, and TL-WIN-006 to 008 are "Couldn't check").
- Linux: `ufw status`, `nft list ruleset` and `iptables -L` (avoided: `ufw.conf` and the unit state); `/etc/shadow` (no rule reads it); `/sys/kernel/security/apparmor/profiles` (not read); the owners of root's and other accounts' sockets (names left out, `processNamesComplete` false); Samba usershares outside the `sambashare` group (`permission_denied`, TL-LNX-019 "Couldn't check"); other accounts' crontabs (the watch counts the person's own).

### 3.7 The watch's probes per OS (phase 3)

Existing `ProbeId` ids are kept where the meaning matches; the OS's table lists only what it can read.

| ProbeId | Windows | Linux |
|---|---|---|
| probe.platform_integrity | SmartScreen, Smart App Control, UAC level, Secure Boot | AppArmor or SELinux, Secure Boot |
| probe.firewall | `INetFwPolicy2` per profile | the section's reads |
| probe.malware_protection | `IWSCProductList`, tamper protection | absent |
| probe.remote_access, probe.file_sharing, probe.listeners, probe.accounts | the section's reads | the section's reads |
| probe.persistence | Run keys, services, tasks, digested | units, autostart entries, `/etc/cron.d` names, digested |
| probe.persistence_signatures | `WinVerifyTrust` on a new start-up program (hashes the file, as `codesign` does) | absent: no signature to check |
| probe.hosts | `stat` of `%SystemRoot%\System32\drivers\etc\hosts` | `stat` of `/etc/hosts` |
| probe.network_config | proxy (`HKCU\...\Internet Settings` `ProxyEnable`, `AutoConfigURL` set or not) | GNOME proxy mode (`org.gnome.system.proxy mode`) |
| probe.updates | pause, restart waiting | `reboot-required`, apt-check counts |
| probe.scheduled_jobs | count of non-Microsoft tasks | `crontab -l` line count (user), `/etc/cron.d` entry count, user timers |
| probe.logins | absent (the Security log needs admin) | `last -n 50` rows with a host column, counted (`/var/log/wtmp` readable, unverified) |
| probe.shell_startup | absent | `stat` of `~/.bashrc`, `~/.profile`, `/etc/profile`, `/etc/bash.bashrc`, `/etc/profile.d` entries |
| probe.hooks | `AppInit_DLLs` with `LoadAppInit_DLLs`, and Image File Execution Options `Debugger` values, counted (T1546.010, T1546.012) | `/etc/ld.so.preload`, `LD_PRELOAD` |
| probe.system_extensions | third-party kernel drivers (services of type 1 outside the Windows folder), counted | `/proc/sys/kernel/tainted` and the `/proc/modules` count |
| probe.ssh_keys | `stat` of `%USERPROFILE%\.ssh\authorized_keys` | `stat` of `~/.ssh/authorized_keys` and `/etc/ssh/sshd_config` |
| probe.host_metrics | `GetSystemPowerStatus`, free disk | `/proc/loadavg`, `statvfs`, `/sys/class/power_supply` |
| probe.profiles, probe.lockdown_mode, probe.library_apps, probe.backup, probe.sudo_config, probe.apps, probe.app_signatures, probe.exposure | absent in phase 3 except `probe.exposure` (Nearby sharing) | absent except `probe.sudo_config` (`/etc/sudoers.d` entry names counted, `stat` of `/etc/pam.d/sudo`) |

New signal ids replace the macOS words where the meaning differs: `sig.smartscreen`, `sig.uac`, `sig.antivirus_on`, `sig.tamper_protection`, `sig.secure_boot`, `sig.mac_policy`, `sig.kernel_tainted`. Each signal id carries an `os` list in `watch/signals.rs` and in `packages/core/src/watch/signals.ts`, and `fixtures/watch-cases.json` gains a Windows and a Linux case.

## 4. The core changes

### 4.1 The schema

Every change below is in `packages/core/src/domain/system-state.ts`, mirrored in `apps/desktop/src-tauri/src/state.rs` (`#[serde(default, skip_serializing_if = "Option::is_none")]` on each new field) and checked by `system-state.guard.ts`. A new enum value is added to the TypeScript union, the Rust enum and the guard's list together.

Reused as they are, with the meaning a rule author already reads:

| Field | Windows | Linux |
|---|---|---|
| `diskEncryption.systemVolumeEncrypted`, `method` | BitLocker protection on, `bitlocker` | root on LUKS, `luks` |
| `firewall.enabled` | private and public profiles on | `ufw` or `firewalld` on |
| `firewall.stealthMode`, `blockAllIncoming` | null | null |
| `platformIntegrity.execPolicyEnabled` | SmartScreen for apps, or Smart App Control | null |
| `platformIntegrity.systemProtectionEnabled` | null | AppArmor enabled or SELinux enforcing |
| `platformIntegrity.apps`, `inserts` | `not_supported_on_os` | `not_supported_on_os` |
| `updates.*` (the existing six) | `automaticCheck` and `autoInstallOs` from `NoAutoUpdate` and `AUOptions`; `lastCheckAt` from `LastSearchSuccessDate`; `appStoreAutoUpdate` from the Store policy; the rest `null` or `"unset"` | the apt or dnf keys of section 3.3; `pendingCount` from apt-check |
| `screenLock.*` | `requirePassword` = password on wake; `screensaverIdleSeconds` = seconds until the PC locks; `delaySeconds` null | GNOME or KDE values |
| `accounts.*`, `passwordPolicy.*`, `listeners.*` | as macOS | as macOS |
| `remoteAccess.ssh`, `screenSharing` | OpenSSH server; Remote Desktop | SSH server; desktop sharing |
| `remoteAccess.remoteManagement`, `remoteAppleEvents`, `internetSharingService` | null | null |
| `remoteAccess.internetSharing`, `airdrop` | `"unset"` | `"unset"` |
| `fileSharing.enabled`, `shares` | a non-special share exists; `path` holds the share name | Samba active; `path` from `smb.conf` |
| `persistence.items` | services and tasks; `plistPath` holds the registry key or task path | units; `plistPath` holds the unit file |
| `loginItems.*`, `browsers.*`, `ssh.*`, `dotfiles.*` | as macOS (`ssh.keys[].mode` null) | as macOS |

`LaunchItem.plistPath` keeps its name (DESIGN.md: "No field renames"); its doc comment becomes "where the item is defined: the plist on macOS, the registry key or task path on Windows, the unit file on Linux".

Added, all optional:

- `Host.edition?: "home" | "pro" | "other"` (Windows); `Host.desktop?: "gnome" | "kde" | "other"` and `Host.distro?: "ubuntu" | "fedora" | "other"` (Linux).
- `DiskEncryption.state?: "on" | "off" | "encrypting" | "decrypting" | "suspended" | "on_locked" | "waiting_for_activation"` (Windows).
- `Firewall.profiles?: { private: boolean; public: boolean; domain: boolean | null }` (Windows); `Firewall.inboundDefaultBlock?: boolean | null` (Windows: the public profile's default inbound action; Linux: `ufw`'s `DEFAULT_INPUT_POLICY`, null under `firewalld`); `Firewall.tool?: "ufw" | "firewalld" | "nftables" | "none"` (Linux).
- `PlatformIntegrity.secureBoot?: boolean | null` (both); `uacLevel?: "always" | "default" | "no_dim" | "never_notify" | "off"` (Windows); `macPolicy?: "apparmor" | "selinux" | "none"` (Linux); `preload?: Section<{ fileSet: boolean; envSet: boolean }>` (Linux, nested so a read failure never hides the rest, as `apps` and `inserts` are).
- `MalwareEngine` gains `"third_party"`. `MalwareProtection.realTime?: boolean`, `tamperProtected?: boolean | null`, `signatureAgeDays?: number | null`, `signatureUpToDate?: boolean | null` (Windows).
- `Updates.pausedUntil?: string | null`, `restartPending?: boolean | null`, `lastInstallAt?: string | null`, `pendingSecurityCount?: number | null`.
- `RemoteAccess.nearbySharing?: "everyone" | "my_devices" | "off" | "unset"` (Windows); `remoteControlApps?: readonly { name: string; running: boolean }[]` (both; `name` display-only, matched against a fixed product list, so it is also a closed word).
- `FileSharing.permissionsRead?: boolean` (Windows, false: no rule may read `guestAccess` there).
- `LaunchItemScope` gains `"service"`, `"scheduled_task"` (Windows) and `"user_unit"`, `"system_unit"` (Linux).
- `FixEffort` gains `"half_day"` (TL-LNX-001).
- `SettingsPane` gains the panes of section 4.5.

`packages/core/src/rules/helpers.ts` gains `WINDOWS_ONLY`, `LINUX_ONLY` and `optionalField(state, section, field)`, which returns the value or an `unknown` outcome with `not_supported_on_os`.

### 4.2 The catalogue by `Os`

- `packages/core/src/rules/windows/` (`tl-win-001.ts` to `tl-win-029.ts`, `index.ts` with `WINDOWS_CATALOG`, version `0.1.0`, `cisEdition` "CIS Microsoft Windows 11 Stand-alone Benchmark v5.0.0") and `packages/core/src/rules/linux/` (`tl-lnx-001.ts` to `tl-lnx-028.ts`, `LINUX_CATALOG`, `0.1.0`, "CIS Ubuntu Linux 24.04 LTS Benchmark v2.0.0"), beside `rules/macos/`.
- `packages/core/src/rules/index.ts`: `catalogFor(os: Os): RuleCatalog`, exported from `packages/core/src/index.ts`.
- The 27 production importers of section "State of the tree": a core function that defaults `catalog = MACOS_CATALOG` keeps the parameter and loses the default, so the compiler finds every caller; the desktop reads one catalogue from `app/container.ts`, which exports `catalogFor(PLATFORM)` (section 5, item 1). `guided/next.ts` and `guided/plan.ts` build their `RULES_BY_ID` map from the catalogue they are given, not at module load.
- `fixCatalogJson` runs per catalogue: `packages/core/fixtures/fix-catalog.json` (macOS, unchanged), `fix-catalog-windows.json`, `fix-catalog-linux.json`. `tests/fix_catalog_contract.rs` checks each OS's JSON against that OS's Rust table on every OS, since both are plain data.
- The catalogue tests (`packages/core/test/rules/`) run per catalogue: every title has a verb, every `deep_link` row has a `guided.where`, every `manual` row has steps, the banned-word lists, the reading-age caps. Each rule gets the table-driven file of DESIGN.md's test plan, with `not_applicable` on the other two OSes' fixtures.

### 4.3 Fixtures

- New in `packages/core/src/fixtures/`: `windows-home.ts` (a Windows 11 Home laptop: Device Encryption waiting for activation, Defender on with tamper protection, SmartScreen `Warn`, UAC default, the daily account an administrator, sleep after 10 minutes with a password on wake), `windows-hardened.ts`, `ubuntu-desktop.ts` (a fresh 24.04: no LUKS, `ufw` installed and off, AppArmor on, unattended upgrades on, GNOME idle 300 s and lock delay 0, the daily account in `sudo`, no SSH server, Firefox from the snap with one extension), `ubuntu-hardened.ts`, `fedora-workstation.ts` (`firewalld` on, SELinux enforcing, no automatic install, the daily account in `wheel`).
- `windows-minimal.ts` stays. Its comment's expectation changes from "36 not_applicable" to the WIN catalogue's outcomes on four sections.
- Each starts hand-written from the documented defaults and is marked so. The real-machine pass replaces it with that machine's `talos-collect` output, with the account name replaced by `alex` and the hostname nowhere (the collectors never read it).
- `packages/core/scripts/emit-fixtures.ts` writes the new JSON files; `tests/serde_roundtrip.rs`'s `EXPECTED` list grows by five.
- The Rust parsers' own fixtures are the captured texts and value tables under `src-tauri/tests/fixtures/{windows,linux}/`, one per source and per distro, so a parser test reads exactly what a real machine printed.

### 4.4 Copy per OS

- `packages/core/src/platform/words.ts`: one table, `PLATFORM_WORDS[os]` with `device` ("Mac", "PC", "computer"), `settingsApp` ("System Settings", "Settings", "Settings"; "System Settings" for KDE), `asker` ("macOS", "Windows", "Your computer") and `osName` ("macOS", "Windows", the distro's name). The desktop reads it through one helper.
- `apps/desktop/src/guided/copy.ts`: the 58 lines that say "Mac" or "macOS" take `{device}`, `{asker}` or `{settingsApp}`. The macOS strings render exactly as today; a copy test compares every rendered macOS string with its current text. Lines that only make sense on one OS stay per OS: `RESULT.password` is "macOS asks for your password once. I never see it." on macOS, "Windows asks for your permission once for these. I never see your password." on Windows, "Your computer asks for your password once. I never see it." on Linux (phase 2 only; phase 1 draws no password line).
- Each catalogue's own text (titles, explanations, steps, `guided.where`) is authored for its OS. Linux steps are written for GNOME; a rule whose steps differ on KDE carries an optional `fixKde?: { settingsPath, steps, verify }` (a new optional `Rule` field, LNX only), and the panel picks it when `host.desktop` is `kde`.
- `NOT_ANTIVIRUS` and the "What will you read?" and "Does this leave my Mac?" chips get per-OS answers; the Linux answer says "Linux has no built-in virus protection, and I don't add one."
- The explainer prompts' 10 "Mac" places take `device` from the context's `os`. The canary and fixture tests run once per OS.

### 4.5 "Show me where" per OS

`SettingsPane` stays one closed enum, and the webview still names a pane, never a URL. In Rust, `SettingsPane::url()` becomes `target(self, os, desktop) -> Option<PaneTarget>`, where `PaneTarget` is `Url(&'static str)` (opened from Rust by `tauri-plugin-opener`, as today) or `Launch(PaneBin, &'static [&'static str])` (a program with literal arguments, run like a collector command). A pane with no target on this OS answers `not_supported`, and the rule shows "I'll show you how" instead. The macOS URLs do not change.

Existing values are reused where the page has the same purpose (`firewall`, `software_update`, `lock_screen`, `users_groups`, `sharing`, `login_items`); new values are added only for pages macOS does not have.

Windows (every `ms-settings:` URI below is on Microsoft's launch-settings list unless marked):

| Pane | Target |
|---|---|
| `device_encryption` | `ms-settings:deviceencryption` |
| `firewall` | `windowsdefender://network/` (unverified; fallback `ms-settings:windowsdefender`) |
| `app_browser_control` | `windowsdefender://appbrowser/` (unverified; same fallback) |
| `virus_protection` | `windowsdefender://threat/` (unverified, not seen in any list; fallback `ms-settings:windowsdefender`) |
| `uac` | Launch `%SystemRoot%\System32\UserAccountControlSettings.exe`, no arguments |
| `user_accounts` | Launch `%SystemRoot%\System32\netplwiz.exe`, no arguments |
| `software_update` | `ms-settings:windowsupdate` |
| `power_sleep` | `ms-settings:powersleep` |
| `signin_options` | `ms-settings:signinoptions` |
| `users_groups` | `ms-settings:otherusers` |
| `lock_screen` | `ms-settings:lockscreen` |
| `remote_desktop` | `ms-settings:remotedesktop` |
| `optional_features` | `ms-settings:optionalfeatures` |
| `installed_apps` | `ms-settings:appsfeatures` (unverified for Windows 11) |
| `nearby_sharing` | `ms-settings:crossdevice` (on the list; unverified that it lands on Nearby sharing) |
| `network_advanced` | `ms-settings:network-advancedsettings` |
| `login_items` | `ms-settings:startupapps` |

Linux, GNOME (Launch `/usr/bin/gnome-control-center <panel>`) and KDE (Launch `/usr/bin/systemsettings <module>`):

| Pane | GNOME 46 and later | KDE Plasma 6 |
|---|---|---|
| `lock_screen` | `privacy screen` | `kcm_screenlocker` |
| `users_groups` | `system users` | `kcm_users` (unverified) |
| `remote_desktop` | `system remote-desktop` | none |
| `sharing` | `sharing` | none |
| `firewall` | none: GNOME has no firewall panel | `kcm_firewall` (plasma-firewall, with `ufw` and `firewalld` backends) |

The argument after the panel name selects a sub-page (GNOME 46's `cc-panel.c`). Secure Shell is a dialog inside the System panel with no sub-page name, so TL-LNX-016 has no pane. The noble man page lists an older release's panels; the source is what counts. That Fedora's current GNOME keeps these names is unverified.

`software_update` launches `/usr/bin/gnome-software --mode=updates` on GNOME and `/usr/bin/plasma-discover --mode update` on KDE (both flags unverified). On any other desktop every Linux pane has no target, and every row reads "I'll show you how".

The pane launcher is `PaneBin`, a third enum beside `exec::Bin` and `FixBin`, so neither a collector nor a fix can start a GUI program, and the pane launcher cannot start a collector or fix program. On Windows its programs get the clean environment of section 3.5 and sit in the folder `GetSystemDirectoryW` returns. On Linux a window needs the session, so `PaneBin` keeps exactly six variables from the app's own environment (`DISPLAY`, `WAYLAND_DISPLAY`, `XDG_RUNTIME_DIR`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_CURRENT_DESKTOP`, `HOME`) and no other; this is the one launch that inherits anything, and what it starts is a Settings window with a fixed page argument.

### 4.6 The AI on Windows and Linux

- `ExplainerContext` already carries `os` and a regex-checked `osVersion` ("10.0.26100", "24.04"). Nothing else in it changes, so the canary test holds as written.
- The system prompt is built from the OS's catalogue (`buildSystemPrompt(catalogFor(os))`), with the device word of section 4.4.
- ChatGPT: the loopback OAuth listener, the token exchange and the webview `fetch` are portable. The five secret items go to the Windows Credential Manager or the Secret Service through `keyring`. With no Secret Service on a Linux session (a minimal desktop), `secret::set` fails, and the Connect row reads "Needs a keyring on this computer" with the provider not offered.
- Claude plan: off through `TALOS_CLAUDE_PLAN_OFF` in the Windows and Linux release jobs (decision 15). Its route is compiled for macOS only, so `ai/claude_code.rs`'s `codesign`, `/private/tmp` and `getpwuid_r` need no Windows code. A later pass designs the per-OS binary check.
- On this Mac: `ai/sidecar.rs` and `talos-ai` are macOS only; elsewhere `ai_availability` answers `device_not_eligible`, and Your AI does not draw the row.
- Developer mode's Claude API key and Ollama routes are portable and stay.

## 5. The UI changes

Kept to what must differ:

1. **One platform constant.** `vite.config.ts` defines `__TALOS_PLATFORM__` from `TAURI_ENV_PLATFORM` (the Tauri CLI sets it for `tauri dev` and `tauri build`), folded to `macos`, `windows` or `linux`; the demo build reads `?os=` instead, so the harness can shoot all three. `check_capabilities` gains `desktop` on Linux. Every OS difference in the UI reads these two and nothing else.
2. **The words of section 4.4.**
3. **The area rows.** The diagnosing panel lists only the sections the OS collects; a `not_supported_on_os` section is not drawn. "What did you check?" lists such sections under "What I can't see on Windows" (or "on Linux"), never as "Couldn't check". Area nouns that differ: `loginItems` is "Startup apps" on Windows and Linux.
4. **Phase 1's panel.** No "Fix these for me", no password line, no lock rows and no unlock row (open question 3). The primary is "Show me where", which `checkup/rows.ts` already picks when every ticked row carries the `show` note. `manual` rows gain a new note, "I'll show you how" (`RowNote` `how`), and join the walk: the walk card draws the rule's steps and "I've done it", which re-reads the rule's section once, as the pane step's watcher does. It is not the paid "Check again"; the walk's re-reads are free on macOS too. `packages/core/src/chat/recipe.ts` gains a `manual_steps` later reason for them.
5. **Settings.** Your AI draws no On this Mac row, and Claude as "Not available yet". Privacy hides the Full Disk Access and Automation rows (no TCC). The watch section is hidden until phase 3. "What I watch" lists the OS's probes.
6. **The title strip.** Windows and Linux get the native window frame (`titleBarStyle`, `hiddenTitle` and `trafficLightPosition` move to `tauri.macos.conf.json`), so the strip loses the traffic-light inset through a `data-os` attribute on the root element.
7. **No app menu off macOS.** `menu::build` runs on macOS only; About and Settings live behind the gear, and Quit in the tray menu (phase 3) and the window's close button. Shortcuts already read `CmdOrCtrl`.
8. **The tray (phase 3).** Windows: the 320 px window above the icon. Linux: the menu, and a click that opens the main window on the watch card.

## 6. The security model per OS

### 6.1 What stays word for word

On every OS: the four boundaries and their order; code collects and judges, the model explains, fixes come from a fixed table; the collectors' `Section` contract and the nine reasons; `detail` written by our code, never output; no shell, no `sh -c`, no interpolation; absolute paths and literal arguments; `env_clear()`; stdin null, the 1 MiB cap, the timeouts, the cancel flag, `collect::guarded`; raw output never logged outside `debug-raw`; the engine's purity; the evidence kinds and `SAFE_STRING_PATTERN`; `toExplainerContext` as the only builder; everything under "What it never receives"; the model's closed id lists, the validators and `containsCommandText`; "nothing runs until you tap"; the fix engine's preview, five-minute plan store, `fix_apply` taking a plan id only, the bound slots filled from Rust's own fresh listing, the batch excluding choice, secret and pane rows, the recheck as the verdict; the CSP and the two capability files; no `shell`, `fs`, `http` or `opener` permission for any webview; the network table.

### 6.2 Windows

- Boundary 1: "Run allow-listed binaries" reads, on Windows, "call read-only Windows APIs: registry values opened with `KEY_READ`, literal WQL queries, the read methods of five COM interfaces, and the `Net*`, IP helper, service manager and power APIs named in this document. No collector starts a program." The "Files the collectors open" list gains the browser roots, `%USERPROFILE%\.ssh` and the Windows dotfile list, with the OneDrive placeholder rule. "Permissions": no TCC; nothing to grant; a read that needs administrator rights is `needs_admin`.
- Boundary 4: the privilege path is the helper of section 1, phase 2. The line "The app cannot run as root, cannot start a privileged helper" changes on Windows to: "The app never runs elevated. For an admin plan it starts its own signed helper once through the Windows elevation prompt; the helper runs that plan's catalogue rows and exits. Nothing elevated outlives the plan." This changes the boundary: on macOS no Talos code ever runs as root (Authorization Services launches Apple's own tools), while on Windows the helper is Talos code running elevated. What limits it: it is a separate small crate with no network, no webview and no file reads; it takes rule ids only; it rebuilds every line from a table compiled into the same release; it lives where only an administrator can write; and the app verifies its signature before every launch.
- Data at rest: the Keychain rows read "Windows Credential Manager, through the `keyring` crate"; `<app data>` is `%APPDATA%\si.taloslabs.desktop`, whose default ACL is the account's own, so "mode 0600" reads "readable by this account only".
- Network: unchanged. The OAuth listener binds `127.0.0.1` only (whether Windows Defender Firewall asks about a loopback-only listener is a real-machine check).

### 6.3 Linux

- Boundary 1: the allow-list is section 3.4's three programs. "Files the collectors open" gains: the fixed list of system configuration files of section 3.3, each read for named keys only and capped at 1 MiB (`/etc/os-release`, `/etc/group`, `/etc/passwd`, `/etc/ufw/ufw.conf`, `/etc/default/ufw`, `/etc/apt/apt.conf.d/20auto-upgrades`, `/etc/dnf/automatic.conf`, the display manager files, `/etc/security/pwquality.conf` and `faillock.conf`, `/etc/samba/smb.conf`, the usershare files, unit files' `ExecStart=` first token, `~/.config/autostart/*.desktop`, `~/.config/kscreenlockerrc`); the `/proc` and `/sys` files of section 3.3; the browser roots, `~/.ssh` and the dotfiles as on macOS. A value that is not one of the named keys never leaves the parser. Why this is the same rule as macOS: on macOS these settings are read through `defaults read` and the launchd plists, which are files too; on Linux the app reads them without a program in between. The readme's "What it never does" first bullet gains the sentence "On Linux, settings are files: the app reads named settings from a fixed list of system configuration files."
- Boundary 4: the helper of section 1, phase 2, under pkexec, with the same wording change as Windows. It also writes one fixed file (TL-LNX-006's `20auto-upgrades`), the only write the helper makes that is not a program's. pkexec gives the helper a clean environment of its own. The polkit action allows only `auth_admin_keep` for an active local session; `allow_any` and `allow_inactive` are `no`, so a remote or locked session can never use it.
- Data at rest: the Secret Service (GNOME Keyring or KWallet) through `keyring`; `<app data>` is `~/.local/share/si.taloslabs.desktop`, mode 0600 as on macOS.

### 6.4 Lines of SECURITY-MODEL.md that change

Wording only on macOS; the additions above apply to their OS. Each lands in the package that builds the thing it describes.

1. "Four boundaries", item 1: "Run allow-listed binaries with no shell" gains "on macOS and Linux; on Windows, read-only API calls".
2. Boundary 1, "Exec allow-list": the table gains the Linux rows; one line says Windows collectors run none.
3. Boundary 1, "How a command runs": the Linux per-`Bin` environment and the Windows `SystemRoot` rule.
4. Boundary 1, "Files the collectors open": the Windows and Linux lists.
5. Boundary 1, "Permissions": TCC applies to macOS only.
6. Boundary 4, "Privilege path": a Windows and a Linux paragraph.
7. Boundary 4, "What can never happen", the privileged-helper line, per section 6.2.
8. "Webview and CSP": `open_settings_pane` maps to a URL or a launch per OS; `PaneBin` is listed; `tauri-plugin-autostart` is used on Linux only; the Windows Run value is written by Rust.
9. "Data at rest": the credential store per OS.
10. "Known limits": "It assesses the current user only" gains "and, on Windows, only what a standard user may read".

## 7. Verification

### 7.1 What this Mac can prove

This Mac cannot compile for Windows or Linux, run their code, or see their APIs. What runs here, in `pnpm test` and `cargo test`:

- Every TypeScript change: the schema and guard, the WIN and LNX rules on their fixtures, `catalogFor`, the per-OS copy (with every macOS string compared to today's text), the walk's `how` note, the explainer canaries per OS. Core is pure, so these results hold on every OS.
- Every Rust parser in `collect/windows/*.rs`, `collect/linux/*.rs` and `collect/portable/*.rs`, on the captured texts and value tables of section 4.3, because the parsers are compiled on every OS.
- The fix tables of phase 2 as data: every literal against its pattern, every Windows and Linux row against `fix-catalog-windows.json` and `fix-catalog-linux.json`, the helper's argument parser, the exit-code bit layout.
- The macOS build, unchanged: `ci.yml` stays as it is, and every package of section 8 must leave it green.

What this Mac cannot prove: that any `cfg(windows)` or `cfg(target_os = "linux")` line compiles, that an API returns what the parser expects, that a read works as a standard user, that the Tauri bundle builds with the system libraries.

### 7.2 The workflow file to add

`.github/workflows/platforms.yml`. It needs a push to GitHub, which the maintainer must approve; nothing in this document pushes. Runner minutes on Windows cost twice Linux's on private repositories.

```yaml
name: platforms

on:
  push:
  pull_request:

concurrency:
  group: platforms-${{ github.ref }}
  cancel-in-progress: true

env:
  # The Claude plan route waits for a per-OS binary check (DESIGN-PLATFORMS decision 15).
  TALOS_CLAUDE_PLAN_OFF: "1"

jobs:
  ubuntu:
    runs-on: ubuntu-24.04
    timeout-minutes: 60
    steps:
      - uses: actions/checkout@v4
      - run: sudo apt-get update
      - run: >
          sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file
          libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - uses: dtolnay/rust-toolchain@stable
        with:
          components: clippy
      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: apps/desktop/src-tauri
      - run: pnpm install --frozen-lockfile
      - run: pnpm -r typecheck
      - run: pnpm -r test
      - run: pnpm --filter @talos/desktop build
      - run: cargo test
        working-directory: apps/desktop/src-tauri
      - run: cargo clippy --all-targets -- -D warnings
        working-directory: apps/desktop/src-tauri
      # The collector on a real Ubuntu: every section ok or a fixed reason, and core's guard accepts the JSON.
      - run: pnpm scan --build
      - run: pnpm --filter @talos/desktop tauri build --bundles deb,rpm
      - uses: actions/upload-artifact@v4
        with:
          name: talos-linux-unsigned
          path: |
            apps/desktop/src-tauri/target/release/bundle/deb/*.deb
            apps/desktop/src-tauri/target/release/bundle/rpm/*.rpm
          retention-days: 7

  fedora:
    runs-on: ubuntu-24.04
    timeout-minutes: 60
    container: registry.fedoraproject.org/fedora:44
    steps:
      - run: >
          dnf install -y git gcc gcc-c++ make curl wget file nodejs pnpm
          webkit2gtk4.1-devel openssl-devel libappindicator-gtk3-devel librsvg2-devel libxdo-devel
      - uses: actions/checkout@v4
      - uses: dtolnay/rust-toolchain@stable
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter @talos/desktop build
      - run: cargo test
        working-directory: apps/desktop/src-tauri
      - run: pnpm scan --build

  windows:
    runs-on: windows-2025
    timeout-minutes: 75
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - uses: dtolnay/rust-toolchain@stable
        with:
          components: clippy
      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: apps/desktop/src-tauri
      - run: pnpm install --frozen-lockfile
      - run: pnpm -r typecheck
      - run: pnpm -r test
      - run: pnpm --filter @talos/desktop build
      - run: cargo test
        working-directory: apps/desktop/src-tauri
      - run: cargo clippy --all-targets -- -D warnings
        working-directory: apps/desktop/src-tauri
      - run: pnpm scan --build
      - run: pnpm --filter @talos/desktop tauri build --bundles nsis
      - uses: actions/upload-artifact@v4
        with:
          name: talos-windows-unsigned
          path: apps/desktop/src-tauri/target/release/bundle/nsis/*.exe
          retention-days: 7
```

The Fedora image tag and its package names (`webkit2gtk4.1-devel`, `libappindicator-gtk3-devel`, `pnpm` from Fedora's repositories) are unverified and are the first thing the job will correct. `scripts/scan-cli.ts` needs two changes first: the collector's file name gains `.exe` on Windows, and it evaluates with `catalogFor(state.host.os)`.

### 7.3 What each job proves

| Job | Proves | Does not prove |
|---|---|---|
| ubuntu | the TypeScript is OS-neutral in fact (paths, line endings); every `cfg(target_os = "linux")` line compiles; the Linux parsers and the portable parsers pass; clippy's deny list holds on Linux; the collectors run on a real Ubuntu 24.04 kernel and file tree and produce JSON the guard accepts; the Tauri bundler builds a .deb and an .rpm against WebKitGTK 4.1 | anything about a desktop session: the runner has no GNOME, no session bus, no display and no Secret Service, so `screenLock` reads `tool_missing` and the keyring fails. It runs as a user with passwordless `sudo`, which the collectors never use |
| fedora | the Fedora unit and path table compiles and its parsers pass; the collectors run on a Fedora file tree | the same desktop limits, inside a container with no systemd, so every `systemctl` read is unavailable there |
| windows | every `cfg(windows)` line compiles with MSVC; the `windows`, `winreg` and `wmi` crates link; the collectors run against a real registry, WMI and COM and produce JSON the guard accepts; NSIS bundles with WebView2 | anything specific to Windows 11 client: `windows-2025` is Windows Server 2025. It has no Device Encryption, no Smart App Control, no consumer Settings pages, and its job runs as an administrator, so it cannot show what a standard user may read |

### 7.4 What only a real machine can check

Windows 11, once as a standard user and once as an administrator account (UAC filters its token), on Home and on Pro:

- Each "user (unverified)" read of section 3.2 as a standard user: `INetFwPolicy2`, `MSFT_MpComputerStatus`, `IWSCProductList`, `IAutomaticUpdates2`, `GetExtendedTcpTable`, the Secure Boot key. Each one that fails becomes `needs_admin` in the table and in the copy.
- The BitLocker property's value on: a Home laptop with a local account (expected 8, waiting for activation), the same after a Microsoft account sign-in (1), a Pro machine with BitLocker off (2), during encryption (3) and suspended (5).
- The pause value after "Pause for 1 week", and its absence after "Resume".
- The StartupApproved first byte after switching an app off in Settings > Apps > Startup.
- The Nearby sharing value for each of the three choices.
- Every pane of section 4.5 opens the named page on 24H2 and on the current release; the three `windowsdefender://` URIs; `netplwiz.exe`'s checkbox with and without "Only allow Windows Hello sign-in".
- Phase 2: the UAC prompt names "Talos Labs" and the verified publisher on a signed build; No gives `cancelled` and runs nothing; a batch of every admin row raises one prompt; the exit-code results match the recheck; a swapped `talos-elevate.exe` is refused before the prompt.
- Phase 3: the window above the icon with the taskbar at the bottom and on the left; the toast under the app's name after an install; the Run value after the watch switch goes on, and its entry in Settings > Apps > Startup.
- Phase 4: SmartScreen's warning on the first downloads of a signed installer; the per-machine install and uninstall.

Ubuntu 24.04 and Fedora Workstation, on GNOME, and Ubuntu once on KDE Plasma (Kubuntu):

- `gsettings get` from the app's clean environment returns the person's values.
- The LUKS walk on a default encrypted install, on LVM inside LUKS, and on an unencrypted install; what a ZFS-encrypted install looks like.
- `ufw.conf` and the unit state before and after `sudo ufw enable`; `firewalld` on Fedora.
- `apt-check`'s output on a machine with a pending security update, and its time on a slow disk.
- The usershare files with and without the `sambashare` group.
- What a fresh install listens on beyond loopback (the TL-LNX-020 allow-list).
- Every Linux pane of section 4.5 on GNOME 46 (Ubuntu) and Fedora's GNOME, and the KDE modules.
- Phase 2: the polkit dialog's text; one dialog for a batch; `auth_admin_keep` covering a single fix right after; dismissing it gives `cancelled`; the helper refused when started without pkexec.
- Phase 3: the `ksni` icon on Ubuntu's GNOME (with Ubuntu's AppIndicator extension), its absence on Fedora's GNOME and the switch's line there, and the icon on KDE; a click opening the watch card; the autostart entry starting the watch after a log-in.
- Ubuntu 26.04 LTS: one pass of the phase-1 list.

## 8. Build order and file ownership

Every package leaves `pnpm typecheck`, `pnpm test`, `cargo test`, `cargo clippy -D warnings` and the harness green on macOS, and changes no macOS output. From package 2 on, it also leaves `platforms.yml` green.

Phase 1:

1. **P1, the tree builds everywhere.** `Cargo.toml`: the macOS crates under `[target.'cfg(target_os = "macos")'.dependencies]`; `windows`, `winreg`, `wmi` under `[target.'cfg(windows)'.dependencies]`; on Linux, `tray-icon` with the `ksni` feature (Cargo unifies features, so the vendored crate switches backend) and `rfd` with its Linux backend. `cfg` gates in `tray.rs` (`observe_wake`, the activation policy), `lib.rs`, `commands.rs` (`MainThreadMarker`), `fix/admin.rs` (the backend dispatch, a `not_supported` stub elsewhere), `fix/admin_authorization.rs`, `fix/pty.rs` (Unix), `ai/claude_code.rs` and `ai/sidecar.rs` (macOS), `capabilities.rs` (`is_bundled`). `tauri.macos.conf.json` takes `externalBin`, the sidecar build step and the three title bar keys. `exec::Bin` variants gated per OS. `Fail::io` on `ErrorKind`. Nothing collects yet.
2. **P2, CI.** `.github/workflows/platforms.yml` (section 7.2), `scripts/scan-cli.ts`. Waits for the maintainer's approval to push.
3. **P3, core.** The schema additions, guard, Rust mirror and roundtrip; `catalogFor` and the 27 importers; `platform/words.ts`; the empty `WINDOWS_CATALOG` and `LINUX_CATALOG`; `fix-catalog-*.json`.
4. **P4, Linux collectors (Ubuntu).** `collect/portable/` (the moves), `collect/linux/`, the Linux `Bin` rows, the captured fixtures. Then **P4b, Fedora**: `distro.rs` rows and the Fedora fixtures.
5. **P5, the Linux catalogue.** The 28 rules, their tests and fixtures, `docs/RULES-LINUX.md` and its CIS map.
6. **P6, Windows collectors.** `collect/windows/`, the API layer, the captured value tables.
7. **P7, the Windows catalogue.** The 29 rules, their tests and fixtures, `docs/RULES-WINDOWS.md` and its CIS map.
8. **P8, the UI.** Section 5's items 1 to 7, the per-OS pane targets and `PaneBin`, the `how` note, the copy, the Settings rows, the harness shots per OS from the demo's `?os=`.
9. **P9, the real-machine pass and the fixtures it captures.** Then the readme's "Platform support", "Requirements" and "What it reads" sections, SECURITY-MODEL lines 1 to 5 and 8 to 10, TASKS row 45.

Phase 2: **P10** the elevated-rows crate and the Linux helper, the polkit policy, pkexec in `FixBin`; **P11** the Windows helper, `ShellExecuteExW`, `WinVerifyTrust`; **P12** the catalogue rows' `apply` kinds and the copy; SECURITY-MODEL lines 6 and 7. Phase 3: **P13** the Linux tray, the SNI check and autostart; **P14** the Windows tray, placement and the Run value; **P15** the probe tables, the signals and the playbook rows. Phase 4: **P16** NSIS and signing; **P17** .deb, .rpm and the repositories.

File ownership. The macOS collectors (`collect/macos/**`), the macOS rules (`packages/core/src/rules/macos/**`), the fix catalogue (`fix/catalog.rs`), the watch's macOS probes and the existing UI keep working unchanged; the platforms work adds modules beside them. It owns, alone: `collect/{windows,linux,portable}/**`, `packages/core/src/rules/{windows,linux}/**`, `packages/core/src/rules/index.ts`, `packages/core/src/platform/**`, the new fixtures, `apps/desktop/src-tauri/crates/talos-elevate/**` (the Windows and Linux fix rows and the helper), `fix/{elevate_windows,elevate_linux}.rs` (the launch code), `watch/{probes_windows,probes_linux}.rs`, `tauri.{windows,linux,macos}.conf.json`, `.github/workflows/platforms.yml`, `docs/design/DESIGN-PLATFORMS.md`, `docs/RULES-WINDOWS.md`, `docs/RULES-LINUX.md`. Shared, region-local, under the message-first rule of DESIGN-SIMPLE section 12 (name the file and lines to the other session, wait for the answer, commit by path, never `git add -A`, never checkout, reset or stash): `Cargo.toml`, `collect/mod.rs`, `exec.rs`, `lib.rs`, `tray.rs`, `commands.rs`, `settings_pane.rs`, `state.rs`, `system-state.ts` and its guard, `guided/copy.ts`, `checkup/rows.ts`, `chat/recipe.ts`, `app/container.ts`, `vite.config.ts`, `screens/Settings.tsx`, `docs/design/SECURITY-DETAILS.md`, `docs/TASKS.md`, `readme.md`. The 27 `MACOS_CATALOG` importers are touched once, in P3, in one commit per package, with the list sent first. `watch/cycle.rs` is not touched until phase 3, and then only by the session that owns it.

## 9. Open decisions

Only what cannot be defaulted.

Answered by the maintainer on 2026-10-19:

- When: the Windows work starts after V1 ships for macOS. Nothing in this plan runs before that.
- Question 1: Linux is not for now. The plan keeps the Linux sections as reference, and the build order drops P4, P5 and the Linux parts of P10 to P17. P1 still gates the macOS crates by `cfg`, since the Windows build needs the same gates. Without Linux the estimate in section 10 falls from 66.5 to about 46 days, and phase 1 from 33 to about 22.5.
- Questions 2 and 5 lapse with Linux. Questions 3, 4 and 6 stay open for when the Windows work starts.

1. **Does Linux ship at all?** No Linux distribution has built-in malware protection, so the Linux check-up can never say anything about it, and the Linux audience overlaps with people who audit their own machines. Default: yes, as planned, with decision 16's line. The alternative is Windows only.
2. **Which distributions?** Default: Ubuntu 24.04 LTS, then Fedora Workstation; Ubuntu 26.04 LTS as soon as its pass is done. Linux Mint (Ubuntu underneath, but the Cinnamon desktop, so other panes and screen lock keys), Debian and Pop!_OS are out unless you name them.
3. **Pricing per platform, and what phase 1 sells.** The licence is an offline Ed25519 key with no device or OS binding, so one key already works on every OS. Phase 1 has no in-app fixes, so the paid tier would only hold "Check again". Default: phase 1 builds are a free preview with no shop link; the €24 a year licence covers every OS from phase 2.
4. **The Windows signing route, and when.** An OV certificate on a hardware token or cloud HSM, or Azure Trusted Signing (whether it accepts a Slovenian sole trader or company is unverified). Either takes days to weeks of identity checks and has a yearly cost. Default: start it at the beginning of phase 2, so the first public Windows build is signed.
5. **The Linux repositories at taloslabs.si.** An apt and a dnf repository need hosting and a GPG key kept offline. Default: yes; the alternative is a signed .deb and .rpm download with no updates.
6. **Windows 10.** Default: no. Its support ended in October 2025 and its Settings pages differ.

## 10. Size estimate

In working days for this codebase, by one person, including tests and copy, excluding certificate and review lead times:

| Package | Days |
|---|---|
| P1 the tree builds everywhere | 2 |
| P2 CI (and the first round of fixes it finds) | 1.5 |
| P3 core | 2.5 |
| P4 Linux collectors, Ubuntu, then Fedora | 5 + 1.5 |
| P5 the Linux catalogue (28 rules) | 4 |
| P6 Windows collectors | 6 |
| P7 the Windows catalogue (29 rules) | 4.5 |
| P8 the UI | 3 |
| P9 the real-machine pass and fixtures | 3 |
| **Phase 1** | **33** |
| P10 to P12 fixes: the Linux helper and polkit 4, the Windows helper and UAC 5, rows and copy 2, real machines 2 | **13** |
| P13 to P15 the watch: Linux tray and autostart 3, Windows tray and Run value 3, probes, signals and playbook 7, real machines 2 | **15** |
| P16 and P17 packaging and signing: NSIS and Authenticode 2.5, .deb, .rpm and repositories 3 | **5.5** |
| **All four phases** | **66.5** |

The largest uncertainty is the real-machine pass: each "unverified" read of section 3.2 that turns out to need admin costs a rule's rework, and the Windows numbers assume most of them hold.

## 11. Unverified behavior

Windows:

- Whether a standard user can read `MSFT_MpComputerStatus`, `IWSCProductList`, `INetFwPolicy2`, `IAutomaticUpdates2`, `GetExtendedTcpTable` with owners, and the Secure Boot registry key. No primary source says either way.
- The meaning of the BitLocker Shell property's values: empirical (`windows_exporter`), not documented by Microsoft.
- The pause registry values, the StartupApproved byte layout, `NearShareChannelUserAuthzPolicy`'s values, `ShellSmartScreenLevel` and the `SmartScreenEnabled` strings: community sources only.
- The `windowsdefender://` URIs (none is on Microsoft's site; `threat` is not on any list I saw), whether `ms-settings:crossdevice` lands on Nearby sharing, and `ms-settings:appsfeatures` on Windows 11. Windows has no URI for "Advanced sharing settings".
- The default of Remote Assistance (`fAllowToGetHelp`) on Windows 11.
- A user-level read of Windows Hello enrolment.
- The CIS Microsoft Defender Antivirus Benchmark v1.0.0's numbers, and the exact release days of the CIS Windows 11 Stand-alone v5.0.0 and Ubuntu 24.04 v2.0.0 editions (CIS gives the month only). I read Tenable's audit pages, not the CIS PDFs.
- `Windows.Devices.Radios` from an unpackaged desktop app without admin (the phase-3 disconnect step).
- Whether Azure Trusted Signing serves a Slovenian business.
- Arc for Windows' profile path.

Linux:

- The installed modes of `/etc/ufw/ufw.conf`, `/etc/default/ufw` and GDM's `custom.conf` (the packaging points to 0644).
- Whether `gsettings get` works with no session bus, and whether a distro overrides GNOME's lock defaults.
- Whether Ubuntu 24.04 switches its AppIndicator extension on by default.
- Whether Tauri passes the `ksni` backend's clicks through `TrayIconEvent`; P1's Linux build shows it.
- Fedora: whether an `sshd.socket` exists, non-root `dnf -C`, what the `FedoraWorkstation` zone allows beyond the port range, and whether its SELinux policy lets a user read `enforce`.
- `kcm_users` as a module name.
- The guest-account script on current LightDM flavours.
- How Ubuntu's installer encrypts a ZFS root.
- What a fresh Ubuntu Desktop listens on beyond loopback.
- That a kernel update creates `/var/run/reboot-required` (the hook that writes it is packaged).
- The Firefox snap and the Flatpak browser profile paths.
- What Ubuntu 26.04 LTS changed.

Both:

- Anything that needs a build: this Mac has no Windows or Linux target, so every `cfg` gate in section 8's P1 is read from the source, not compiled.
