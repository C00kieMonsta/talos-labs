# Product reference

For project setup and contributions, start with the [README](../readme.md). This reference describes the commercial app and its implemented features. Source code is licensed under [Apache-2.0](../LICENSE.md). Paid-feature gates describe the official distribution and do not restrict the rights granted by that licence.

Talos Labs is a personal security assistant for your Mac, with a yearly licence at €39. It checks security settings against the CIS Apple macOS Benchmark, watches for changes, checks selected files for known malware, and helps you review software threats. It explains the evidence and offers fixed, confirmed actions. Detection runs locally and does not depend on an AI model. There is no Talos account or backend. Optional AI explanations use Apple Intelligence, an experimental downloaded local model, or a connected ChatGPT or Claude plan. Remote AI receives bounded summaries and model-directed chat text. Local recall, scanner file contents and collected secrets stay outside that context. Gmail review has a separate read-only connection and explicit choice before sharing message excerpts with remote AI. Background monitoring and internet threat research have separate controls. Talos Labs lives at taloslabs.si; the shop is https://taloslabs.si/shop.

The task ledger, every request the owner made and its state, is [docs/TASKS.md](TASKS.md). The OS-assistant research, current refactor and follow-up releases are in [docs/OS-ASSISTANT-REFACTOR.md](OS-ASSISTANT-REFACTOR.md). The broader local/cloud assistant roadmap is in [docs/AI-SECURITY-ROADMAP.md](AI-SECURITY-ROADMAP.md). The design documents are listed under "Repo layout".

The current integration adds local ClamAV file checks, persistent detections, confirmed move and restore, and opt-in Downloads folder monitoring. A separate confirmed action can stop same-account native programs matched to a detected file. Settings offers experimental embedded Qwen3.5 2B and 4B models, with verified downloads of 1.28 GB and 2.74 GB. They need no Ollama. Verified host isolation remains future work. See [docs/DESIGN-LOCAL-PROTECTION.md](DESIGN-LOCAL-PROTECTION.md) for current limits and the stronger containment design.

## The check-up

Home starts with guidance and a check-up status. The checklist stays closed until you choose View checklist or a guided step needs it. On the first launch, Check my Mac starts the settings check. Later launches start it automatically. Guide me reviews the findings one at a time and works without AI. The three labelled destinations are Guide, Security and Settings. All checks opens the expert report. Check-up status describes settings only. File detections and software alerts appear in the review panel, with their own actions.

The chat has one security panel with Review, Watch, History and AI tabs. Review combines the check-up summary, file detections, software updates and dated research cards. Watch puts each monitoring switch beside its state. AI holds the account and connection controls. Header indicators make disconnected AI and inactive monitoring visible. Settings holds app preferences and advanced setup. Protection status still combines saved evidence in a local answer without starting a scan or AI request.

The History tab adds a local timeline of retained checkups, monitoring changes, file detections, response outcomes, software checks, updates and security research. Search authored evidence by words, source and local calendar window, or follow entries that share a native file incident ID. Each entry keeps its recorded time and scope. View current opens the relevant review without starting another check. History reads no file contents and makes no AI request. New security activity records stay out of model context. The existing activity-log export includes them on request, and Clear the log clears the timeline. Earlier file and software activity is not reconstructed. Storage limits and recording failures can leave gaps.

A failed FileVault check offers Set up FileVault beside the finding. The focused Review card explains recovery choices and opens the exact System Settings pane on request. Talos checks the result before marking the step done. The interface uses light surfaces and a dark title strip.

The default view guides people with little technical knowledge. Review shows local file alerts and software actions. General security news, installation paths, version lists and hashes are optional details. An expert technical profile or Developer mode opens the detailed view. Confirmed malware alerts, incomplete checks and older evidence stay explicit in both views. Unsupported software updates offer a note to share with the person who set up the app or project.

Recovery keeps evidence and approval explicit. Unavailable file status blocks new work while Stop and reload remain usable. A stalled AI connection check offers Change AI after ten seconds without resending the question. Revoking automatic updates cannot be overwritten by an older settings read. Saved process results show their full check date and require a fresh check for current evidence.

Delayed reads cannot overwrite a newer detection alert or carry a status answer into a new report. AI recovery stays bound to its provider and model selection. Interrupted actions preserve verified and partial outcomes. If file status cannot be loaded, Reload file status reads the saved records without repeating an action. Invalid research dates remain visible as unavailable evidence.

The expanded checklist shows a grade, the urgent finding and a list of fixes. Fix these for me runs the selected changes from the fixed catalogue. A change only you can make opens the relevant System Settings pane or gives its steps. Talos rechecks supported settings while you change them. Guidance, the checklist and the expert report use the same results.

The main window speaks only when it is opened. A step you put off with "Do this later" stays away for 7 days. A failing check you know about and do not want to change gets "Leave it alone, I know the risk": the check stays in the report with its points, the score card says how many things you chose to leave, the step never comes back and nothing nags. It clears itself when the check passes, and "Ask me again" on the finding's detail undoes it before then. See [docs/DESIGN-ACCEPT.md](DESIGN-ACCEPT.md). The flow is specified in [docs/DESIGN-SIMPLE.md](DESIGN-SIMPLE.md) and [docs/DESIGN-HOME-V2.md](DESIGN-HOME-V2.md).

## Storage cleanup

Open Storage to review agent history, application and browser caches, developer build output, large downloads and manually selected folders. Quick and deep scans show coverage and partial-result warnings. Search, filter, sort and select eligible findings, then review a Trash move. Protected source folders, repositories, worktrees and sensitive application data remain read-only. Cleanup receipts keep original paths in memory, and disk capacity refreshes without another scan.

System insights show snapshots, memory use, missing launch-service executables, deleted open files and Docker storage. They offer native settings shortcuts without stopping processes or deleting system data. Storage scans and receipts stay local and are not sent to AI. See [the feature parity and safety notes](STORAGE.md).

## Local assistant workflows

Ask “What changed today?”, “Show file activity this week” or “Search security history for FileVault” without connecting an AI. The answer shows up to six dated saved events and links each citation to History. “This week” starts on Monday. “Recently” uses the past seven calendar days. Saved events describe earlier observations and do not establish current protection. Three completed recall exchanges stay in memory. Clearing the activity log retires their questions, answers and pending reads. Local recall questions and evidence are excluded from later model context.

Choose Tasks, or press Cmd/Ctrl+K, to open History, message review, file checks, software checks, app signatures, monitoring or settings. These choices navigate to a workflow. The native menu bar also has fixed History and Email Review entries. Opening either starts no scan or AI request.

Check an email opens a Gmail review workspace. Connect through Google's browser sign-in, choose a recent message, or review up to ten recent inbox messages. The native integration is read-only. It does not send, move, delete or mark messages as read. A registered Google Desktop OAuth client is required at build time. [Development setup](DEVELOPMENT.md#gmail-account-integration) describes that prerequisite.

Local review checks bounded message text and extracted HTML links for observable indicators. It loads no message images or active content. Attachments and sender authentication are outside its scope. Automatic review is off by default. When enabled, it checks recent mail at launch and on a fifteen-minute schedule while the app is running. Enabling review, connecting or changing accounts, and Check now can also start a check immediately. Background message bodies are discarded after local assessment. Only bounded headers and warning labels remain in memory, and the Guide receives counts and status only.

Optional email AI review assesses one selected message or up to five recent excerpts in sequence. The exact text is available in a preview. Sharing with a remote provider needs a separate checkbox for those excerpts. Email text does not join settings chat, local recall, automatic security briefings or the activity log. The model has no tools. Quotes must match the supplied text. No result authenticates a sender or establishes that a message is safe.

The Guide also prepares a short security briefing from saved settings, file, software and Watch observations. Missing, partial and stale evidence stay visible. Optional AI perspectives use only authored source states and aggregate counts. They do not start a new scan or change the Mac. Person-initiated questions take priority over background model work.

App review reports signature and quarantine-attribute coverage for a bounded Applications-folder inventory. It reads at most 60 app bundles. Inventory limits, excluded or unreadable app entries and tool failures stay explicit. An incomplete inventory count is a lower bound. Missing download marks do not prove whether Gatekeeper checked an app. Signatures do not establish notarization or malware status. Run a full Mac check for fresh app evidence; a settings-only recheck reuses the previous app observation. Background app signatures share a per-cycle tool budget. Large batches can leave later apps unchecked. Arbitrary selected-app assessment remains planned.

## Software security

The Watch tab beside the chat includes an optional internet threat watch. A connected ChatGPT or Claude plan searches for recent critical vulnerabilities, active exploitation, compromised packages and images, certificate incidents and vendor or cloud breaches. Research covers products beyond a fixed list. It runs every six hours while Talos is running, with manual research available too. A provider or model without web-search support returns an error. It does not fall back to a memory-only answer.

Product discovery reads app metadata, Homebrew formula names, Python distribution metadata and npm package-lock files in selected projects. Up to eight project folders can be selected through the native picker. Research sends product names and up to 20 public products or services you choose to follow. Versions, paths and file contents stay local. Each run includes up to 60 detected product names plus followed names. Larger inventories rotate across runs. The AI is instructed to cite primary sources. Native validation requires citations observed in that run's web tools, bounded output and recent source dates. It does not independently verify every factual claim. Results remain labelled AI research for human review.

Home shows research that may concern detected or followed products. A product-name match does not prove an affected version, reachability or compromise. Other incidents appear as general awareness. Failed research keeps the previous report and its timestamp. Notifications use the watch notification setting and deduplicate reports sharing a source for the same product. Background attempts are persisted and limited to one per six hours, including failures. Nothing runs while Talos is quit. Stopping research discards its result, though an HTTP request already sent may finish at the provider.

Separate local version checks read PHP and Node.js headers and LiteLLM distribution metadata. Three named LiteLLM payload files are checked against published hashes. Refresh alerts downloads the Node.js security working group database and public PHP core and LiteLLM advisories from fixed GitHub endpoints without uploading inventory. These exact checks remain limited to their supported products and locations. They do not establish exploitation. Both layers remain separate from the posture score and execute no package code or AI-authored actions. Containers, remote hosts, certificate trust stores and cloud accounts require separate exposure checks.

Software can be updated from **Review → Software checks and updates → Review update** for supported Homebrew Node.js and PHP installations. Talos previews the version change and verifies it after installation. A separate checkbox approves daily updates within the selected major version for 30 days while the app runs. It starts off and can be revoked. nvm versions and app-owned runtimes remain separate installations and need their owning manager. ChatGPT sign-in now uses rotating OAuth credentials in a private local file. It does not ask for or retain the Mac password.

## The menu bar watch

With a licence, Talos Labs can live in the menu bar. A Rust loop re-reads the Mac every 15, 60 or 240 minutes through 27 fixed read-only probes (settings, start-up lists, listening ports, the hosts file, `sudo` and SSH server config, installed apps and their signatures, profiles, system extensions, scheduled jobs, login hooks, shell start-up files, network config, logins) and compares each with its own stored baseline. The first cycle writes the baseline and rates nothing. A pure function rates every change: calm, worth a look, or act now. A lone new item is worth a look; act now needs a guard that flipped, a change in System Settings you say was not you ("Did you just change this?"), or two signals from different listings within a day. The settings probes do not scan file contents: it runs `codesign` on a new start-up program or app bundle and reads sizes, modes and dates for the rest.

When an AI is connected, the watch makes one model call per cycle, at most 24 a day, with ids, booleans and counts only. The model may explain the rating in one sentence, pick up to three probes to re-read, and name steps from a fixed playbook. The playbook has 26 compiled actions with published sources, including NIST SP 800-61, CISA's #StopRansomware Guide and Apple's guidance. Containment is a user choice. The disconnect step opens Network and asks the person to disconnect every active network link. Incoming firewall filtering is a separate measure and does not stop outgoing traffic. Recovery opens Network, keeps firewall settings intact and says the cause must be addressed first. Completing the guide does not verify isolation or malware removal.

The window under the icon is four rows: the state word, one line (the judge's one sentence when it answered, else when it last checked or the top item's headline), one button ("Check now", "Show me" or "See what to do") and "Open Talos Labs". "Look into this" on an item runs one counted judge call plus the item's probes as a visible list of steps. "Watch closer for an hour" (or a day) tightens the interval to 15 minutes and then lets it go back. "What I watch" in the main window lists every probe grouped by the five Cyber Essentials controls, with what needs a signed build, root or Full Disk Access, and what the app cannot see at all. Notifications are graded by the threat: nothing on calm; at most one quiet note a day when something is worth a look; the alert when something needs doing now. Both taps open the chat on the watch card. The settings watch is separate from the opt-in file checker. See [docs/DESIGN-WATCH.md](DESIGN-WATCH.md), [docs/DESIGN-WATCH-WINDOW.md](DESIGN-WATCH-WINDOW.md), [docs/DESIGN-THREATS-V2.md](DESIGN-THREATS-V2.md) and [docs/DESIGN-AGENT.md](DESIGN-AGENT.md).

## The daily reading

The panel's eyebrow, after "Today:", says how today went, in a word and a clause built from counts: "Calm. No change today.", "Worth a look.", "Act now.", "Couldn't check." or "Checked." (the check-up ran, the watch did not). Rust keeps one row per local day in `<app data>/daily.json`, scores, grades, counts and enums only, capped at 90 rows. "Your week" draws a 7 and 30 day score chart from those rows. No model text is in that file. With an AI connected, one model paragraph a day reads the day's counts; it is kept in `last-brief.json` and shown on "Your week" and the Overview (docs/DESIGN-DAILY.md section 4). See [docs/DESIGN-DAILY.md](DESIGN-DAILY.md).

## Design rule

Code collects and judges. The LLM explains. Fixes come from a fixed table.

- Collectors (Rust, `apps/desktop/src-tauri`) run a fixed list of read-only system commands, without a shell and without root, and produce a `SystemState` made of booleans, enums, counts, versions, ports, process names and config paths.
- The rule engine (TypeScript, `packages/core`) turns that state into a score, a grade and a list of findings. It is pure: no OS access, no network, same output for the same input.
- The explainer receives rule ids, statuses, severities and numbers. It never receives text from the machine, never writes fix steps and never runs anything. Every finding has an authored explanation and a complete fix, so the app is complete with AI switched off.
- The fix engine (Rust, `src-tauri/src/fix`) applies only entries of a compiled-in catalog. Each entry is an absolute program path and literal arguments. The user interface cannot name a program or add an argument; it names a rule and, where a rule needs one, picks a key or a login item from the scan result.

The boundaries are described in [docs/SECURITY-MODEL.md](SECURITY-MODEL.md).

## Design

The look follows the Mineral design system: warm sand, paper and clay surfaces, hairline borders, the system font, a rust accent that is only ever an action colour, and a status that always has a word and an icon. The kit's prototype was ported class for class and the kit folder itself is no longer in the repo; the app icon is the Mineral spiral, generated from `apps/desktop/brand/mineral/app-icon/icon-1024.png`. Tokens, the severity and grade colours with their contrast numbers, and the icon policy are in [docs/DESIGN-MINERAL.md](DESIGN-MINERAL.md); the voice and the copy rules are in [docs/DESIGN-WARMTH.md](DESIGN-WARMTH.md); motion is in [docs/DESIGN-PLAYFUL.md](DESIGN-PLAYFUL.md). Every motion marks an event and stops; nothing loops while the app waits, except the spiral's fade while a model request runs.

<img src="apps/desktop/brand/mineral/app-icon/icon-1024.png" width="96" alt="Talos Labs app icon: a thin spiral on a sand square">

## Requirements

- macOS 26 or later. The app is a universal build and runs on Apple silicon and Intel.
- For AI explanations: a ChatGPT Plus or Pro account, a Claude Pro or Max account, or Apple silicon with Apple Intelligence turned on. Without any of them the AI card says so and everything else works.
- Optional: Full Disk Access, to read browser extension folders. Optional: Automation permission for System Events, to read login items. Both are asked for in place when a check needs them, never during onboarding.
- For the menu bar watch: a licence key. Without one there is no tray item.

## Install

Download the DMG from https://taloslabs.si/download, open it and drag Talos Labs to Applications. It needs macOS 26 or later; one universal build runs on Apple silicon and Intel. The first check-up starts from "Check my Mac".

## Remove

Open Settings, Privacy and choose "Remove Talos from this Mac". It stops the menu bar watch and removes its login item, disconnects Gmail and signs out of ChatGPT and Claude, deletes its Keychain items and its folders in Application Support, Caches and Logs (the log, the licence, the last report, the watch's files), and clears the settings and memory the window keeps. Start-up files an earlier build moved aside stay where they are, and the last screen shows the folder. Then quit and drag Talos Labs from Applications to the Bin.

## What it reads

| Area | Source on macOS |
|---|---|
| Disk encryption | `fdesetup status` |
| Firewall | `socketfilterfw` global state, stealth mode, block all incoming |
| Gatekeeper and SIP | `spctl --status`, `csrutil status` |
| XProtect | the XProtect bundle version |
| Software updates | `com.apple.SoftwareUpdate` and `com.apple.commerce` preferences |
| Screen lock | `sysadminctl -screenLock status`, screensaver idle time |
| Accounts | admin group membership, guest and automatic login settings |
| Password policy | `pwpolicy getaccountpolicies` |
| Listening ports | `netstat -anv -p tcp` |
| Remote Login, Screen Sharing, Remote Management, Remote Apple Events | `launchctl print-disabled system` and ports 22, 5900, 3283; the `com.apple.AEServer` row, absent meaning off |
| File Sharing | `sharing -l` share paths and guest access, port 445 |
| AirDrop, Internet Sharing | `defaults read com.apple.sharingd DiscoverableMode`; the `com.apple.nat` preference |
| Installed apps | `/Applications` and `~/Applications`: extended attribute names through `listxattr(2)`, then `codesign --verify --strict` and `-dvv` per bundle, capped at 60 bundles and 15 s |
| Code loaded into every app | `launchctl getenv DYLD_INSERT_LIBRARIES`, the loginwindow LoginHook and LogoutHook keys, whether `/etc/launchd.conf` exists |
| Background programs | plists in the LaunchAgents and LaunchDaemons folders: label, program path, run at load |
| Login items | System Events via `osascript` |
| Backups | `tmutil destinationinfo`, `tmutil latestbackup` |
| Browser extensions | Firefox and Chrome-family extension manifests: name, version, permissions and site access; disabled extensions are skipped |
| SSH | `~/.ssh` permissions and the header of each key, to tell whether it has a passphrase |
| Shell config files | a fixed list (`.zshrc`, `.bashrc`, `.netrc`, `.aws/credentials` and a few more) matched against secret patterns |

Password Review imports Apple Passwords and Chrome CSVs and prepares one source of truth. Optional Pwned Passwords screening checks partial hashes. A connected Claude or ChatGPT can prioritize the inventory using site names and risk counts only. A native change queue generates replacements and pairs with a local Chrome companion for approved form filling and optional submission. Password values stay outside AI and the Talos webview. Account completion is confirmed by the person. Vault saves, MFA and unsupported sites can require manual steps. See [Password assistant](DESIGN-PASSWORDS.md).

The menu bar watch reads the same areas through its own probes plus a few the check-up does not: `/etc/hosts`, the two `sudo` entries under `/etc/pam.d`, the SSH server config and `authorized_keys` (size, mode and date only), profiles and MDM enrolment, system and kernel extensions, `cron` and `at` jobs, the shell start-up files under `/etc`, network services, DNS and proxy settings, recent logins, and app bundles under `~/Library` through `mdfind`. The full list with each probe's source and its ATT&CK technique is in [docs/DESIGN-THREATS-V2.md](DESIGN-THREATS-V2.md) section 2, and in the app under "What I watch".

## What it never does

- Read user documents. File protection reads selected scan files. Software security reads bounded installation metadata and hashes named payload files. The posture collectors read file contents with two narrow exceptions: the first 4 KiB of an SSH key, to classify its header, and the fixed list of shell config files, scanned line by line for secret patterns. In both cases the bytes stay inside the collector. A dotfile hit records the file, the pattern name and the line number, never the matched value. The posture collectors and settings probes open no other file contents: they run `codesign` on a new start-up program or app bundle, which hashes the file itself, read extended attribute names and never their values, and read `/etc/hosts`, the two `sudo` entries under `/etc/pam.d` and the SSH server and `authorized_keys` files for size, mode and date only, plus a count of the SSH server's config folder.
- Read mailboxes you have not connected, messages from other apps, photos, browser history or saved passwords directly from Keychain or browser stores. Password Review can read an Apple Passwords or Chrome CSV only after you choose it in the native file picker. Those imported values stay in native memory and never enter AI, the activity log or stored reports. Connected Gmail is read only and reviewed when you request it or enable automatic review. Sharing email excerpts with remote AI needs a separate choice. Provider credentials remain within their existing credential adapters.
- Send the hostname, the names of shared folders, the arguments of background programs or any file path anywhere. Your account name is part of file paths shown in the report (an SSH key under your home folder, for example). Those paths stay on this Mac and never reach a model.
- Run as root or ask for the administrator password. Collectors never need it, and the fixes the app makes run as you. A fix that needs it (the firewall, remote access, sharing, updates, the guest account, automatic login) opens the right System Settings pane or gives the steps, and the app rechecks while you change it. The app never runs a shell.
- Run anything the catalog does not list, apart from the fixed programs it starts itself: the read-only collectors, the `talos-ai` helper and Anthropic's signature-checked Claude Code, each with literal arguments and no shell. There is no free-form command path, in the app or in the AI.
- Make unapproved threat-research connections. Internet threat watch requires its own opt-in and sends product names to its selected provider and web services every six hours. It is separate from the explanation provider setting. Structured local advisory downloads require Update advisories. File-rule and model setup downloads also require their explicit Settings actions. For AI connections: The check-up and the fixes open no connection. With a licence and ChatGPT or Claude connected, the explanation and posture-watch traffic includes the sign-in (the provider's own page in your browser and, for Claude, a fetch of Claude Code from Anthropic unless a signed copy is already installed), the short summary sent for each explanation, model-directed chat turns excluding local recall, the watch's one judge call per cycle (at most 24 a day, a "Look into this" you start counting as one) and, for ChatGPT, a token refresh to OpenAI when the sign-in is about to expire or once after OpenAI rejects the current token on a request. Developer mode adds a Claude API key or a local Ollama server. On-device explanations make no outbound AI connection. Separately enabled internet threat watch continues to use its selected remote provider. Explicit advisory, file-rule and model downloads remain available.
- Open URLs supplied directly by the webview. Local advisory links resolve an ID to an upstream URL. Research sources resolve stored indices to public HTTPS URLs observed in the provider web results. Message-review guidance resolves a fixed Apple or FTC ID. Provider sign-in, shop and playbook links use their existing allow-lists.
- Let the model act. The model names ids from closed lists: rule ids, probe ids, playbook action ids, chat intents. The app draws the card; nothing runs until you tap its button. A reply that claims to have changed something, or speaks as the app, is dropped.

## In-app fixes

Five fixes run in the app: the screen lock delay, a login item, an SSH key's passphrase, the SSH folder's permissions and AirDrop. Each opens a sheet with the plain-words change, the commands it will run, and the line that reverses it. They run as you, straight away, with no password dialog, no script and no shell; then the affected sections are rechecked and the finding turns green or tells you what happened. A fix for an SSH key without a passphrase asks for the new passphrase in the app and runs `ssh-keygen -p` on that key only.

The check-up groups the fixes that need no choice and no secret (three of the five: the screen lock, the SSH folder and AirDrop; never the SSH key or a login item) into one batch behind one tap. Each item is the same catalog command line as the single fix, rechecked one by one afterwards, and an item that fails does not stop the others. The batch engine is described in DESIGN-V03.md section 3 and [docs/SECURITY-MODEL.md](SECURITY-MODEL.md).

Settings the app does not change for you get a button that opens the right System Settings pane: FileVault, account changes, and the fixes that need the administrator password and have a pane (the firewall, macOS updates, the guest account, automatic login, remote access and sharing). V1 runs no administrator command (docs/DESIGN-V1-NO-ADMIN.md). The app then watches the setting while you are away and rechecks on its own when you come back. A fix with no pane (SIP, App Store updates, the password length, a background program that points at a missing file) shows its steps; for the background program the app shows its file in Finder and you move it to the Bin.

Rules, their fix kind and the exact commands are in [docs/RULES.md](RULES.md). The engine's rules are in DESIGN-V02.md section 5.

## Rules

36 rules, ids `TL-MAC-001` to `TL-MAC-036`, pinned to the CIS Apple macOS 26 Tahoe Benchmark v1.0.0 where a control exists. The last five (032 to 036) came with the watch's second detection layer and cite Apple's Platform Security Guide or an ATT&CK technique where CIS has no control.

| Category | Rules | Covers |
|---|---|---|
| encryption | 1 | FileVault |
| network | 3 | firewall on, stealth mode, no program listening on the network |
| platform | 4 | Gatekeeper, SIP, XProtect presence, bounded app signature and quarantine metadata |
| updates | 5 | automatic check, download and install; nothing pending; App Store updates |
| access_control | 6 | password after lock, screen saver timeout, non-admin daily account, guest off, no auto-login, password policy |
| remote_access | 4 | Remote Login, Screen Sharing, Remote Management and Remote Apple Events off |
| sharing | 3 | no guest access to shared folders, AirDrop limited to contacts, Internet Sharing off |
| persistence | 4 | background programs, orphaned launch items, login items, nothing loaded into every app |
| backup | 2 | Time Machine configured, backup within 7 days |
| browser | 1 | no extension reads every website |
| developer | 3 | SSH keys have a passphrase, `~/.ssh` is private, no secrets in shell config |

Severity weights: critical 20, high 8, medium 4, low 2, info 0. The score starts at 100 and each failing rule deducts its weight. A failing critical rule caps the score at 59. A rule that could not be checked deducts nothing but marks the report incomplete.

The full table with pass conditions and fixes is [docs/RULES.md](RULES.md). The benchmark section numbers are in [docs/CIS-MAP.md](CIS-MAP.md).

## Free and paid

The tiers since 2026-10-20 (docs/DESIGN-TIERS.md, F1 to F4 and P1).

Free, before any purchase: the full check-up, with the real score and grade over every finding. Every critical failing finding is shown in full with how to fix it yourself: "Show me where" opens its System Settings pane, or its steps are shown. The nine checks the app always leaves to you (005, 014, 017, 018, 024, 028, 031, 035, 036) are named too, since the full version adds no fix for them. Every other failing finding is a count with "Unlock", for example "7 more things to fix in the full version." "For you to check" and "Couldn't check" stay visible. Free makes no fix on the Mac. Explanations and chat answers come from Apple Intelligence on this Mac. A ChatGPT or Claude sign-in made earlier stays set up but unused until a licence is active.

Paid, one licence key at €39 a year: the fixes the app can make for you ("Fix these for me" and the single fixes; five today: the screen lock, login items, the SSH key passphrase, the SSH folder and AirDrop), "Check again", the menu bar watch with everything built on it ("Look into this", the closer watch, the playbook steps, the daily rows the watch writes), and connecting ChatGPT or Claude, billed to your own plan. The other fixes open the System Settings pane or give the steps, in both versions. Local file checking, optional Downloads monitoring and confirmed file and program actions are built for the licensed app. Restore remains available without a licence. Verified host isolation and execution blocking remain future work. The chat, the daily reading of the check-ups and "Leave it alone" are free. Paid features stay enabled in eligible builds after the licence year ends. The key covers twelve months of releases. See [Licensing](LICENSING.md).

A valid key pasted under "Unlock" adds the counted items to the result card, ticked, and the primary becomes "Fix these for me" (docs/LICENSING.md, "The lock on the result card").

Licence keys are verified offline with Ed25519 and pasted into the app wherever a lock appears. No account, no phone-home. See [docs/LICENSING.md](LICENSING.md).

## Your AI

The provider is selected explicitly today. Talos does not switch between local and cloud models when connectivity changes. A failed model request leaves native checks and authored guidance available. Advanced in Settings offers the optional downloaded local models. Automatic hybrid routing is proposed in [the roadmap](AI-SECURITY-ROADMAP.md), with separate consent for cloud use and fresh web research.

With a licence, Talos Labs explains things with the AI you already pay for. On this Mac is free. You connect ChatGPT (Plus or Pro) or Claude (Pro or Max) once, on the provider's own sign-in page in your browser; no API key and no second subscription. On Apple silicon with Apple Intelligence turned on, "On this Mac" is the no-account option: it uses the FoundationModels framework through a small signed helper (`talos-ai`) bundled with the app, and nothing leaves the Mac. The Claude route runs Anthropic's own Claude Code program, fetched from Anthropic and signature-checked before every launch, under a Talos-owned config folder, so your own Claude Code setup is never touched. A Claude Code already installed under `~/.local/share/claude/versions` or at `~/.local/bin/claude` is used read-only when it is signed by Anthropic and at least 2.1.259; otherwise the stable build is fetched. Every build offers both ChatGPT and Claude. A build made with `TALOS_CHATGPT_OFF` or `TALOS_CLAUDE_PLAN_OFF` set to any value turns that row to "Not available yet"; with both set, On this Mac is the only option. See [docs/DESIGN-AI.md](DESIGN-AI.md) and [docs/SECURITY-MODEL.md](SECURITY-MODEL.md).

Your check-up and your fixes never leave this Mac. With ChatGPT or Claude connected, Talos Labs sends them:

- a short summary of the results: rule ids, statuses, severities, points, counts and your profile;
- model-directed chat turns you type, with the last six eligible turns. Local recall questions, recalled evidence and pasted-message review are excluded;
- the watch's judge inputs, once per cycle: ids, booleans and counts;
- in a chat turn, the journal's derived scope: counts and ids, no timestamps, no paths, at most 3 000 characters. It is never sent with On this Mac.

No path, process name, file name or other machine text is in any of it. Model output is schema-checked and rendered as plain text. When you connect an AI, Talos Labs tells you once that it does not check what the AI writes; model text in the chat and explanations carries no visible badge, and the provider's name is only in a screen-reader label. One switch in Settings turns it off.

The journal is a log on this Mac of what the app checked, watched and fixed: ids, counts and times, never a path or file contents. Settings, Privacy has "Export the log" and "Clear the log". See [docs/DESIGN-JOURNAL.md](DESIGN-JOURNAL.md).

The chat sits beside the check-up panel from the first screen on, with or without an AI. Talos Labs says one line for each state of the panel, and you type or tap what you want. At most three chips show at a time; they are authored and none needs a model call: before the check "What will you read?" and "Does this leave my Mac?"; while it reads "What are you reading?" and "Does this leave my Mac?"; on the result "What is urgent?", "What did you check?" and "Your week" ("Write this up" while there is under two days of history: a plain-text summary with no path or name in it, copied or saved through a macOS dialog); after the fixes "What's next?", "Check again" (with a licence) and "What did you check?"; after a model answer "Why?", "What's next?" and "What if I leave it?" (answered from the score's own points). "What did you check?" is the journal chip: it lists what this check-up read and what the app cannot see. A model-directed turn goes to the model with the last six eligible turns; the AI may only point at things the check-up already holds, by id. The app draws the card, one live card at a time, and nothing runs until you tap its button. Without a connected AI the chat stays: the typed forms ("what is urgent", "what did you check", "what changed today", "show recent file activity", "check an email", "do it for me", "check again", "leave it alone", "later") still answer. Other model-directed questions receive "I can answer that once your AI is connected." with a "Connect my AI" link. The transcript lives for one check-up and never touches disk. See [docs/DESIGN-CHAT.md](DESIGN-CHAT.md), [docs/DESIGN-CHAT-UI.md](DESIGN-CHAT-UI.md), [docs/DESIGN-HOME-V2.md](DESIGN-HOME-V2.md) and [docs/DESIGN-AGENT.md](DESIGN-AGENT.md).

On Claude the chat holds one Claude Code process for the whole conversation and streams the reply word by word; on ChatGPT the reply streams from the Responses API; On this Mac answers in text and the app derives the cards itself.

Developer mode adds two more providers for people who want them: Claude with your own Anthropic API key (stored in the macOS Keychain), and Ollama on `127.0.0.1:11434`. They receive the same derived document.

## Platform support

macOS 26 and later, universal build. Settings paths and commands are verified on macOS 26 and 27 on Apple silicon. The schema and rule engine are OS-neutral and a `windows-minimal` fixture exists, but there are no Windows or Linux collectors yet.

## Quick start for developers

```sh
pnpm install
pnpm --filter @talos/desktop sidecar:build   # builds the talos-ai helper with xcrun swiftc
pnpm desktop                                 # Tauri dev build with hot reload
pnpm test                                    # vitest in every package
cd apps/desktop/src-tauri && cargo test      # Rust parsers, exec, the fix catalog and the JSON contracts
```

Toolchain versions and the full command list are in [docs/DEVELOPMENT.md](DEVELOPMENT.md).

## Repo layout

```
packages/core        pure TypeScript: rules and the engine, the fix catalog, the guided plan, the explainer chokepoint, the chat
                     intents and grammars, the watch mirror (signals, rating, playbook, fishy flow), the daily reading, the
                     activity timeline, licence parsing
apps/desktop/src     React UI: guided flow, chat, watch window, daily screens, settings, the adapters that talk to Rust
apps/desktop/src-tauri
                     Rust: collectors (collect/), fix engine (fix/), the AI routes (ai/: ChatGPT OAuth, Claude Code, the
                     on-device helper), the watch cycle (watch/), the daily store, the tray; vendor/tray-icon carries a
                     one-line patch for macOS 26+ status items
apps/desktop/sidecar Swift helper talos-ai for Apple Intelligence
apps/desktop/qa      browser QA against the demo build: screenshots, axe, motion
scripts/keygen       licence keygen (keypair, issue, verify); never shipped with the app
scripts/scan-cli.ts  run the collector and the engine from the terminal (pnpm scan)
docs                 rules, CIS map, development, signing, licensing, security model, the task ledger, the QA report, and the
                     design documents: V02, V03 (guided), MINERAL, WARMTH, AI, AI-PRESENCE, WATCH, WATCH-WINDOW, THREATS-V2,
                     CHAT, CHAT-UI, ACCEPT, AGENT, DAILY, PLAYFUL, ITERATION-4 (the index), ITERATION-5, SIMPLE, HOME-V2,
                     JOURNAL, ADMIN-DIALOG (superseded), V1-NO-ADMIN; RELEASE (cutting a release), DISTRIBUTION (the
                     channel and the open legal questions), ADMIN-HELPER (admin fixes after V1)
```

## Status

In development. The app includes guided settings checks, change monitoring, local file detection and response, software advisories and reviewed updates, web threat research, and optional local or cloud explanations. Native and browser evidence is recorded per feature in [docs/QA-REPORT.md](QA-REPORT.md). This is not a malware detection efficacy benchmark. The remaining native and release checks are tracked in [docs/TASKS.md](TASKS.md). Local macOS app builds are signed ad hoc and are not notarised. They are for local testing. [docs/SIGNING.md](SIGNING.md) covers building, installing and granting Full Disk Access, plus the Developer ID release path.

## Known limitations in unsigned builds

In a local build (`pnpm desktop`, or `pnpm desktop:build` without a Developer ID identity) the kernel returns an empty TCP socket table to the app, so the listeners, remote access and file sharing sections show as "Couldn't check" and rules TL-MAC-018 to TL-MAC-022 come back `unknown`, never a false pass. A Developer ID signed build gets the full table. This also means the fixes for TL-MAC-019 to TL-MAC-022 cannot be seen to pass under `pnpm desktop`; their recheck comes back `unreadable`. The watch's listener probe reads the same table, so its network signals read "couldn't check" in those builds too. An unbundled development process also receives notifications under Terminal's name. The measurements are in [docs/notes/socket-table-signing.md](notes/socket-table-signing.md). On an unbundled development build Full Disk Access belongs to Terminal, the responsible app; the bundled app gets its own row. Local app rebuilds may require that grant again.
