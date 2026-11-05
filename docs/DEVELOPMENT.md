# Development

Start with [CONTRIBUTING.md](../CONTRIBUTING.md) for the short setup and review workflow. CI is configured for pull requests, pushes to `main`, and manual runs. The workflow must also be enabled in GitHub repository settings. The release workflow remains manual and separate from contributor checks. See [the open-source launch checklist](OPEN-SOURCE.md) for repository settings.

## Toolchain

| Tool | Version |
|---|---|
| Node | 22.18 |
| pnpm | 10.20, pinned by `packageManager` in the root `package.json` |
| Rust | 1.99 stable, via rustup |
| Tauri | 2.12 (`@tauri-apps/cli` 2.12.3) |
| React | 19 |
| TypeScript | 6.0, strict |
| Vite | 8 |
| vitest | 3 |
| Swift | 6.3, `xcrun swiftc` from the Xcode Command Line Tools, with a macOS 26 or later SDK (FoundationModels) |

Development happens on macOS. The collectors run only on macOS; `packages/core` and its tests run anywhere.

Prerequisites: Xcode Command Line Tools (`xcode-select --install`) on macOS 26 or later, rustup, Node 22, pnpm 10. Then:

```sh
pnpm install --frozen-lockfile
pnpm --filter @talos/desktop build
pnpm sidecar:build
```

The last command builds both `talos-ai` and `talos-local` (see "Sidecar build" below). It needs CMake and downloads pinned llama.cpp source on the first run. `tauri dev` and `tauri build` need both helpers. Model weights are optional and downloaded separately through the app.

Never run `pnpm add` in a package to pull a dependency into the app without checking `docs/SECURITY-MODEL.md`; the webview has no filesystem or shell access by design, and every dependency ships to users.

## Commands

Run from the repo root unless noted.

| Command | What it does |
|---|---|
| `pnpm check` | type checks, TypeScript tests, web build, and version consistency |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm test` | `vitest run` in every package |
| `pnpm --filter @talos/core test` | core tests only; `test:watch` for watch mode |
| `pnpm --filter @talos/desktop test` | desktop tests (jsdom) |
| `pnpm --filter @talos/core fixtures:emit` | writes every TypeScript fixture to `packages/core/fixtures/*.json` for the Rust contract test |
| `pnpm sidecar:build` | builds the Swift helper for both architectures and the local inference helper for the host architecture. Run it after cloning and after changes to either helper |
| `pnpm desktop` | `tauri dev`: Vite on port 1420 plus a debug Rust build with hot reload |
| `pnpm --filter @talos/desktop build` | web assets only, into `apps/desktop/dist` |
| `pnpm --filter @talos/desktop dev:demo` | the web build in demo mode on port 1430: fixture-backed adapters, runs in a plain browser. See below |
| `pnpm desktop:build` | `tauri build`: release binary and bundles. See `docs/SIGNING.md` |
| `pnpm scan` | runs `talos-collect` (building it when missing), evaluates the result and prints a summary. `pnpm scan --json` prints the `ScanReport`; `pnpm scan <state.json>` evaluates a saved `SystemState` instead of running the collector |
| `cargo test` (in `apps/desktop/src-tauri`) | parser, exec, serde round-trip, fix catalog, quoting, plan, privileged-output, batch script and marker, and sidecar protocol tests. Nothing in the default set changes a setting or shows a dialog; the batch script round-trips through `/bin/sh -c` with `echo` and `false` as the programs |
| `cargo test -- --ignored` | smoke and capability tests that touch the real machine (the Automation probe, the real `ssh-keygen -p` on a temp key) |
| `cargo clippy --all-targets -- -D warnings` | the crate denies `unwrap_used`, `expect_used`, `panic` and `string_slice` and warns on `indexing_slicing`; with `-D warnings` a new index site must use `get` or carry an allow with a reason |
| `cargo run --example talos-collect` | dev binary: runs every collector and prints the `SystemState` JSON |
| `cargo run --example talos-collect --features debug-raw` | same, with raw command output logged for parser work |
| `pnpm exec tsx scripts/gen-icons.ts` (in `apps/desktop`) | turns `brand/mineral/icons/*.svg` into `src/components/icons/<Name>Icon.tsx`, `SpiralMark.tsx` and `index.ts`. Generated files; never edit them by hand |
| `pnpm exec tsx scripts/contrast.ts` (in `apps/desktop`) | measures the token pairs in `src/styles/tokens.css`, rewrites `src/styles/CONTRAST.md` and exits non-zero when a pair fails AA |
| `cargo run --example talos-fixes` | prints `FIX_CATALOG` as JSON: rule, lines with placeholders, privilege, recheck, and from v0.3 `batchable`. Used by the contract test and when updating `docs/RULES.md`. Runs nothing |
| `CARGO_TARGET_DIR=target-check cargo run --example talos-login-item-smoke -- --run` (in `apps/desktop/src-tauri`) | opt-in native TL-MAC-025 test: creates a throwaway app and login item, runs the production preview, apply and collector recheck, then removes the QA bundle. Requires Automation. Checks that the original login-item list is preserved. Add `--pause` to hold the QA item until Enter, for a separate app/pane-watcher check |
| `CARGO_TARGET_DIR=target-check cargo run --example talos-tray-smoke -- --run` (same directory) | opt-in native tray test: defers creation past setup, publishes update bursts, checks icon geometry, removes and rebuilds the item. Uses synthetic state and a separate app identifier. Does not load watch settings or run collectors |
| `CARGO_TARGET_DIR=target-check cargo run --example talos-provider-smoke -- --run chatgpt` (same directory) | opt-in live watch call with synthetic input and the existing ChatGPT sign-in; use `--run claude` for Claude. Prints HTTP status and safe error identifiers, never tokens or response bodies. ChatGPT uses the private OAuth file without Keychain prompts. Reports success only after production verdict validation |

Opt-in live threat research: `cargo test --lib live_chatgpt_web_research_passes_production_validation -- --ignored --nocapture` from `apps/desktop/src-tauri`. It uses the saved ChatGPT sign-in and public sample product names. It runs the production web-search transport and report validator without reading the host inventory or changing threat-watch settings.

Live ChatGPT chat QA: `pnpm exec tsx qa/chatgpt-live.ts --run` from `apps/desktop`. It uses the saved native sign-in, synthetic input, the production native transport and the production chat validator. It prints status and counts only. Native `talos-advisories --preview-updates` reads inventory and Homebrew metadata without installing software. `qa/software-updates.ts` covers review, cancel, explicit 30-day consent and revocation in demo mode. Add `--webkit` for WebKit.

`cargo test` needs `apps/desktop/dist` to exist, because `tauri::generate_context!()` embeds `frontendDist` at compile time. Run `pnpm --filter @talos/desktop build` once first. CI does the same.

Native GUI automation needs permission for its host app to click and type. This Codex session runs inside Visual Studio Code. On this Mac's macOS 27.0.1, the pane reached by `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility` is named **Device Control and Data Access**, under Privacy & Security. Enable Visual Studio Code there for the GUI checks, then revoke it after QA if preferred. Older macOS versions call this pane Accessibility. This permission is for the test host. The Talos login-item collector uses the separate Automation permission. Source: [Apple's access guide](https://support.apple.com/guide/mac-help/allow-accessibility-apps-to-access-your-mac-mh43185/mac); current pane name verified through System Settings on 2026-10-22.

To see a report for this machine without the UI:

```sh
pnpm scan          # summary: score, grade, findings with evidence, unavailable sections
pnpm scan --json   # the full ScanReport
```

The script runs `apps/desktop/src-tauri/target/debug/examples/talos-collect` and builds it with `cargo build --example talos-collect` when it is missing (`--build` forces a rebuild). Pass a file path to evaluate a saved `SystemState` JSON instead.

While `pnpm desktop` is running, run `cargo test`, `cargo clippy` and any other cargo check with `CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check` (git-ignored). A check in the default `target/` rewrites `target/debug/talos-desktop` under the running app; macOS then sees a process whose file no longer matches (authd logs a cdhash mismatch) and refuses its admin launches, so a fix reports done and changes nothing.

The macOS 27.2 launch hang captured on 2026-10-29 blocked the main thread in `NSSceneStatusItem`'s scene commit, through `FBSScene _sendUpdate:` and `BSServiceDispatchQueue performAsyncAndWait:`. Tray publications now coalesce until `RunEvent::MainEventsCleared`, after launch callbacks return. The item starts with the current rating and skips unchanged icons and tooltips. The vendored tray code configures images before attachment and avoids redundant tracking-view frame changes. These changes reduce scene updates. The native smoke test checks the lifecycle, but cannot prove that the intermittent AppKit deadlock is eliminated. A [similar Apple-framework deadlock](https://github.com/electron/electron/issues/52437) has been reported upstream.

## Sidecar build

AI explanations run in `talos-ai`, a Swift command-line tool under `apps/desktop/sidecar/talos-ai/Sources/` that links FoundationModels and speaks JSON lines on stdin and stdout. Rust spawns it; the webview never sees it. `apps/desktop/sidecar/build.sh` compiles it with `xcrun swiftc -O` twice, once per target triple, then merges the two with `lipo`:

```
apps/desktop/src-tauri/binaries/talos-ai-aarch64-apple-darwin
apps/desktop/src-tauri/binaries/talos-ai-x86_64-apple-darwin
apps/desktop/src-tauri/binaries/talos-ai-universal-apple-darwin
```

`tauri.conf.json` lists `binaries/talos-ai` under `bundle.externalBin`. `tauri dev` and a plain `tauri build` pick the host-triple file; `tauri build --target universal-apple-darwin` (CI and releases) picks the `lipo` output. The entry file is `Sources/main.swift` with top-level code; do not add `-parse-as-library` or `@main`. The same source builds for both triples because the macOS SDK ships an x86_64 interface for FoundationModels. Details, the protocol and the Rust side are in DESIGN-V02.md section 4.

The three output files are build artefacts, not source; do not commit them. CI runs `pnpm --filter @talos/desktop sidecar:build` before any cargo step. CI runners have no Apple Intelligence, so nothing in `cargo test` or `pnpm test` talks to the real helper; the protocol tests use a fake sidecar binary. Running the helper for real is on the "Only on a real Mac" list below.

## Demo mode and QA harness

The web build can run in a plain browser with every port backed by a core fixture, so the UI can be driven by a script without the Tauri window. `apps/desktop/src/adapters/demo.ts` holds the adapters; `apps/desktop/src/app/demo-boot.ts` reads the options from the page URL (`fixture`, `delay`, `pace`, `explainer`, `reset`, `provider`, `dev`, `onboarded`, `licensed`, `fix`, `fix_delay`, `fail`, `ai`, `ai_ready`, `fda_after`, `automation`, `poll_after`, and from v0.3 `batch`, `scan_error`, `guided`, `memory`, `since`, `continue`, `watch_after`, `technical`). The fix port, the Apple explainer, the buy page and restart are faked and recorded on `window.__talosDemoCalls`; nothing is applied.

```sh
cd apps/desktop
pnpm dev:demo                                                   # http://localhost:1430/?reset=1
pnpm exec tsx qa/snap.ts --port 1430 --out qa/screenshots/mine  # screenshots, light and dark, two sizes
pnpm exec tsx qa/axe.ts --port 1430                             # axe-core, exits 1 on serious or critical
pnpm exec tsx qa/motion.ts --port 1430                          # every motion moment at pace=1 and under reduced motion
```

While sources are being edited, a dev server re-bundles under the harness and shots drift. A static build is stable:

```sh
cd apps/desktop
VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist
pnpm exec vite preview --outDir /tmp/talos-demo-dist --port 1431
pnpm exec tsx qa/snap.ts --port 1431 --out qa/screenshots/mine
```

The v0.3 harness walks the guided check-up as well: every `guided-*` shot from DESIGN-V03.md section 7 "Harness", in both schemes and both sizes, with axe on all of them, plus the assertions listed there (one primary button per step, the 6 s floor, the progress total never shrinking, the recorded `fixPreviewBatch` and `fixApplyBatch` calls). The v0.2 walk runs unchanged with `guided=0`.

Both scripts start the server when nothing answers on the port and stop it afterwards. Demo mode is only reachable when Vite runs with `VITE_TALOS_DEMO=1`; `tauri dev` and `tauri build` refuse that variable (`apps/desktop/vite.config.ts`), and the production bundle carries no demo code. Details and the URL parameters are in `apps/desktop/qa/README.md`; the security note is in `docs/SECURITY-MODEL.md`.

## Gmail account integration

The account integration uses the Gmail API through native Rust. Browser use of Gmail does not require a browser extension or Apple Mail setup. The production app needs a registered **Desktop app** OAuth client. A web application client is a different client type. Google's [desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app) documents system-browser sign-in, PKCE and the local loopback redirect used here.

1. In the intended Google Cloud project, enable the Gmail API.
2. Configure the Google Auth platform branding and audience. Add your test account if the app is in Testing.
3. Add `https://www.googleapis.com/auth/gmail.readonly` under Data Access.
4. Create a Desktop app client under Google Auth platform, Clients. Copy its public client ID.
5. Supply that ID when building the native app. This is a build-time Rust setting. Setting a Vite variable or changing it after the app is built has no effect.

```sh
TALOS_GOOGLE_CLIENT_ID='<your desktop OAuth client ID>' pnpm desktop:build --bundles app
open 'apps/desktop/src-tauri/target/release/bundle/macos/Talos Labs.app'
```

In Talos, open Guide, Review, then Review Gmail. Choose Connect Gmail and complete Google's sign-in in your browser. Return to Talos and choose a recent message. Automatic inbox review is a separate switch and starts off. Sharing an excerpt with remote AI requires a separate choice beside its preview.

Google's read-only grant covers the mailbox. The ten-message limit and inbox-only queries are Talos's application limits, not narrower Google account permissions. A real-account smoke check should verify sign-in, one selected-message review, disconnect and reconnect. These steps are for the account owner to run after configuring their client. Offline QA has not performed them.

No Google client secret is embedded or requested. Refresh tokens are stored in the macOS Keychain. The frontend receives an opaque connection revision and no token. Disconnect removes Talos's saved token and retires pending account work. Google account permissions can also be revoked in the account's third-party access settings.

Google classifies `gmail.readonly` as a restricted scope. Public distribution and any transfer of restricted data to a server have separate verification and assessment requirements. Explicit consent in Talos does not complete Google's review. See the [Gmail scope requirements](https://developers.google.com/workspace/gmail/api/auth/scopes). Testing-mode external apps can receive refresh tokens that expire after seven days. The app must handle reconnects, as described in [Google's refresh-token rules](https://developers.google.com/identity/protocols/oauth2#expiration).

Without a valid client ID, the app shows that Gmail is unavailable in this build. No placeholder client ID is substituted. Offline unit and browser QA use synthetic messages and make no Google account calls. Real sign-in, refresh, revocation and message retrieval remain an integration gate until the registered client is supplied. Google's [Gmail desktop quickstart](https://developers.google.com/workspace/gmail/api/quickstart/python) covers the project setup, independent of the Python sample code.

## Brand assets and icons

The visual source is the Mineral kit (`docs/DESIGN-MINERAL.md`). The app reads only from `apps/desktop/brand/mineral/`; nothing imports from the kit folder.

To add a kit icon: copy the 24 x 24 `currentColor` SVG from `Talos-Labs-Mineral-Design-Kit-v1/icons/svg/` into `apps/desktop/brand/mineral/icons/<slug>.svg`, run `pnpm exec tsx scripts/gen-icons.ts` from `apps/desktop`, then import `<Slug>Icon` from `src/components/icons` and register it in `src/app/icons.ts` (`ICONS`, `SECTION_ICONS`, or whichever map it belongs to). Render it through `<Icon icon={...} />` from `src/components/Icon.tsx`; do not use the SVG directly. Fall back to lucide only when the kit has no glyph, and add the name to `LUCIDE_NAMES` in `icons.ts` so the export test covers it.

The app icon set in `src-tauri/icons/` is generated by `pnpm tauri icon brand/mineral/app-icon/icon-1024.png` from `apps/desktop`; `brand/mineral/app-icon/Talos-Labs.icns` then overwrites the generated `icon.icns`. The DMG background lives at `apps/desktop/src-tauri/assets/dmg-background.png` (copied from `brand/mineral/installer/dmg-background.png`) and is named by `bundle.macOS.dmg.background` in `tauri.conf.json` (see `docs/SIGNING.md`).

## Layout

```
packages/core/src/
  domain/        SystemState, Finding, Rule, ScanReport types. The contract. Change with care.
  ports/         interfaces the desktop app implements
  fixtures/      DEV_MACHINE, HARDENED, ALL_UNAVAILABLE, FRESH_INSTALL, WINDOWS_MINIMAL
  engine/        evaluate(state, catalog, ctx) -> ScanReport
  rules/macos/   one file per rule, one test per rule, index.ts exports MACOS_CATALOG
  explainer/     toExplainerContext, buildSystemPrompt, on-device-prompt (ON_DEVICE_LIMITS, buildOnDevicePrompt), JSON schemas, output validators, limits
  license/       parseLicense, entitled, freeFixRuleIds
  guided/        plan.ts: buildGuidedPlan, planLocked, diffReports, GuidedMemory, parseGuidedMemory (v0.3); pure
packages/core/fixtures/*.json   emitted; read by cargo test
apps/desktop/src/
  adapters/      Tauri-backed implementations of the ports (system state, fixes, licence, secrets, reports), the explainer adapters (Apple, Claude, Ollama), demo adapters
  settings/      non-secret settings in localStorage
  license/       public-key.ts, revoked.ts
  scan/          the scan state machine
  guided/        useGuided (phases), memory.ts (talos.guided), continue.ts (talos.continue), copy.ts, the Explain panel, Connect,
                 screens/Home.tsx (the home: the panel and the chat) and the fishy flow
  checkup/       the check-up panel: ready, diagnosing, result, working, done and closing (docs/DESIGN-HOME-V2.md)
  chat/          the chat beside the panel: controller, reducer, cards, chips, grammars, composer
  screens/       Overview, Findings (All checks), FindingDetail, Settings (About is its last section), MovedAside
apps/desktop/qa/    snap.ts, axe.ts and motion.ts, browser QA against the demo build (see above)
apps/desktop/brand/mineral/   icons, logos, app icon and DMG background copied from the Mineral kit
apps/desktop/scripts/         gen-icons.ts (kit SVG to React), contrast.ts (CONTRAST.md)
apps/desktop/src/components/icons/   generated kit icon components; do not edit
apps/desktop/src-tauri/assets/dmg-background.png   the installer background
apps/desktop/sidecar/
  build.sh       xcrun swiftc for both triples, then lipo
  talos-ai/      Swift sources of the on-device AI helper
apps/desktop/src-tauri/src/
  commands.rs    Tauri command surface
  exec.rs        enum Bin and run(bin, args, timeout, cancel); collectors only, no fix binary
  state.rs       serde mirror of SystemState
  collect/       collect_all, collect_section, macos/<section>.rs
  fix/           catalog.rs (FIX_CATALOG, FixBin, batchable), inputs.rs, plan.rs, admin.rs (the AdminBackend switch), admin_authorization.rs
                 (Authorization Services, Route C), admin_osascript.rs (the admin-osascript fallback build only), privileged.rs
                 (the user-level runner and the timeouts), batch.rs (v0.3), pty.rs (ssh-keygen -p), reveal.rs
  ai/            sidecar.rs (spawn, idle kill, cancel), protocol.rs (JSON lines)
  automation.rs  AEDeterminePermissionToAutomateTarget probe
  menu.rs        app menu
apps/desktop/src-tauri/examples/   dev tools, never bundled: talos-collect (prints SystemState), talos-fixes (prints FIX_CATALOG as JSON), talos-ai-fake (the AI tests' fake helper)
apps/desktop/src-tauri/tests/fixtures/*.txt   verbatim command outputs for parser tests
scripts/keygen/keygen.ts   licence keygen
scripts/scan-cli.ts        collector plus engine from the terminal (pnpm scan)
```

## Adding a rule

One file per rule, one test per rule, one row in `docs/RULES.md`.

1. Create `packages/core/src/rules/macos/tl-mac-0NN.ts` exporting a `Rule` (`packages/core/src/domain/rule.ts`). Pick the next unused id; ids are never reused. `title` is a statement the reader can agree with ("Your disk is encrypted"). Set `severity`, `category`, `cis` (a section from `docs/CIS-MAP.md` or `null`), `os: ["macos"]`, `requires` (sections that must be `ok` before `evaluate` runs), `evidenceKeys` (every key the rule may emit, each matching `SAFE_STRING_PATTERN`), `evidenceVocabulary` (allowed values for every `enum` key), `explanation`, `fix`, `guided` (see "Guided strings" below) and `evaluate`.
2. `evaluate(state, ctx)` is pure. Read `state`, return a `RuleOutcome`. Compare ages against `state.collectedAt`, not `ctx.now`. Return `not_applicable` when the concept is absent, `unknown` with a nested section's reason or `indeterminate` when the data is inconclusive. Never throw on purpose; the engine turns a throw into `unknown` with `rule_error`.
3. Evidence: `bool`, `number`, `enum` and `version` may reach the explainer; `path` and `text` are local-only. An `enum` value outside the vocabulary is downgraded to `text` by the engine. A catalog test asserts no downgrade happens on the fixtures.
4. Fix: the Settings path is primary. Commands are displayed with a copy button when Developer mode shows them. Follow the command policy in `docs/DESIGN.md` section 3 (no `spctl --global-enable`, no `systemsetup`, no `pwpolicy -setpolicy`). A `{path}` placeholder in `args` needs `appliesTo` set to a `path`-kind evidence key of the same rule. Every rule also carries `fix.apply` (`FixApply` in `packages/core/src/domain/finding.ts`): `in_app`, `deep_link` or `manual`. Start with `manual` or `deep_link`; an `in_app` entry follows "Adding an in-app fix" below.
5. Register the rule in `packages/core/src/rules/macos/index.ts` in id order.
6. Add `tl-mac-0NN.test.ts` next to it. Table-driven: pass, fail, section unavailable gives `unknown` with that reason, every `not_applicable` branch, and `WINDOWS_MINIMAL` gives `not_applicable`. Assert status, evidence keys and evidence kinds.
7. Add the row to `docs/RULES.md`. Update "Expected results on the fixtures" and the engine test expectations if the new rule changes a fixture's outcome or score. Update the dev-machine findings snapshot.
8. If the rule cites a CIS control, add the row to `docs/CIS-MAP.md` with the mSCP rule id you verified it against.
9. Bump `MACOS_CATALOG.version`. Any change to a rule's text, severity or condition bumps it too.

### Guided strings

Every rule carries `guided: GuidedStrings` (`packages/core/src/domain/rule.ts`): `headline`, `why`, `verb`, `done` and `where`. They are the only words the guided check-up shows for a rule, and the catalog test enforces the shape, so write them against DESIGN-V03.md section 6 rather than from memory:

- `headline`: the problem, no trailing stop, at most 60 characters. `why`: one sentence, at most 90 characters, ends with a stop. `done`: starts with "Done.", one sentence after it, at most 50 characters. `where`: non-null exactly when `fix.apply.kind` is `deep_link`, says what to do on the opened page, at most 90 characters and two sentences.
- `verb`: at most 22 characters; "Show me where" for every `deep_link` rule and "Details" for every `manual` rule, both exactly.
- No banned word, matched as a whole word: finding, findings, severity, CIS, rule, rules, policy, configuration, SSH, launchd, plist, daemon, sudo, Terminal, TCC, stealth, sysadminctl, command, points. macOS's own labels (FileVault, Remote Login, Time Machine) are allowed.
- `headline` and `why` pass the syllable ceiling of 1.6 with the counter fixed in section 6, after `PRODUCT_LABELS` (`packages/core/src/guided/words.ts`) are stripped; `where` is exempt. Run the core test; it names the string that fails.
- The rest of the rule's text has caps too (`packages/core/test/engine/catalog.test.ts`): `explanation` 240 characters, at most two sentences, none over 120 (031 and 035 are the named three-sentence exceptions); `fix.summary` 70, one sentence, under the same 1.6 counter; `fix.steps` at most three (031 keeps five), each 110 and two sentences; `fix.verify` 80 and `fix.reversible` 80, one sentence each; `confirmTitle` 40.

The table in section 6 is the source for all 31 rules. The fixed strings of the flow itself (the check-up panel, the result card, status lines, the chat) live in `apps/desktop/src/guided/copy.ts` under the same banned-word test. Whether a rule becomes a step at all is decided by `buildGuidedPlan`, not by its strings: `LEFT_ALONE` in `packages/core/src/guided/plan.ts` lists the rules that never become a step.

## Adding an in-app fix

An in-app fix is a row in two tables that must agree, and a contract test that proves they do. Nothing in the UI can run a command that is not in the Rust table. Full shapes are in DESIGN-V02.md section 5 and section 8.

1. Core. Set the rule's `fix.apply` to an `in_app` entry: `choice` (`none`, `share`, `ssh_key` or `all_ssh_keys`), `passphrase`, `needsPassword`, `recheck` (a subset of `requires` plus the sections the commands change; 019 to 022 add `listeners`), `confirmTitle` (a question, "Turn the firewall on?"), `confirmVerb` ("Turn on"), `confirmNote` and `reversible` (one line or `null`). The catalog test in `packages/core` checks these constraints.
2. Rust. Add the entry to `FIX_CATALOG` in `apps/desktop/src-tauri/src/fix/catalog.rs`: the same rule id, the steps as `FixBin` (an absolute program path added to that enum, never to `exec.rs`) plus `Arg::Lit` literals or the placeholder kinds that `inputs.rs` validates, the privilege of each step, and the same `recheck`. Literal arguments must match the literal pattern; `cargo test` checks every one.
3. Contract test. Run `pnpm --filter @talos/core fixtures:emit` to refresh `packages/core/fixtures/fix-catalog.json` (one entry per rule with `kind`, `choice`, `passphrase`, `needsPassword`, `recheck`, `pane`, `watch` and, from v0.3, `batchable`), then `cargo test`. The Rust test asserts `FIX_CATALOG` lists exactly the `in_app` rules with the same `choice`, `needsPassword`, `recheck` and `batchable`. `cargo run --example talos-fixes` prints the Rust table, `batchable` included, for the TypeScript side of the same test; update its snapshot when the table changes. `batchable` is derived on both sides, never set by hand: true when the choice is `none` or `all_ssh_keys` and there is no passphrase. A new row that takes a path or a secret is excluded from batches by construction; a new row that takes neither joins them, so check its admin command is happy to run silenced inside a subshell (DESIGN-V03.md section 3).
4. `docs/RULES.md`. Update the rule's row: fix kind, the commands as `talos-fixes` prints them, and the reversing line.
5. Tests for the commands: a stub program for the pty path, a stderr fixture for the privileged path if the command can fail in a new way. Never apply the fix on your own Mac from a test; the real-machine check is on the "Only on a real Mac" list.

Admin steps go through Authorization Services from the app itself (Route C, `fix/admin_authorization.rs`): one `AuthorizationRef` per app session, created at the first admin action, which is when macOS shows its dialog, and one `AuthorizationExecuteWithPrivileges` per catalogue step with the absolute program path and its literal argv, no shell. `check_step` refuses any program that is not a `FixBin` path and any argument holding a NUL. The reference is freed on quit, when macOS refuses it, and on the credential clock (`CREDENTIAL_TTL`, 290 s from the ask), so a fix after that asks again. The osascript path (`do shell script ... with administrator privileges`, `sh_quote`, `as_quote`) is compiled only under the `admin-osascript` feature (`fix/admin_osascript.rs`), the fallback build: `pnpm --filter @talos/desktop tauri dev --features admin-osascript`. The passphrase for 029 goes through a pty, never an argument. The design, the trade-offs and the real-Mac probes are in docs/DESIGN-ADMIN-DIALOG.md section 11.

## The guided plan

The check-up is a pure function over the report. `buildGuidedPlan(report, gate, profile, memory, now)` in `packages/core/src/guided/plan.ts` returns the ordered steps (one batch, single fixes, show-me-where steps, the permission step, the paywall) and the lists the check-up panel and the chat cards read (left alone, worth a look, technical, later, locked); `planLocked` plans the rules a licence key unlocks; `diffReports` computes "since last time"; `parseGuidedMemory` reads `talos.guided` field by field. None of it touches the OS, the clock or storage, and the same inputs give the same plan, so the expected plans for every fixture are plain assertions in `plan.test.ts` (DESIGN-V03.md section 8 lists them). Ordering, snoozes, the frozen free set and the step shapes are in DESIGN-V03.md sections 1, 4 and 7; change them there first.

The desktop side (`apps/desktop/src/guided/useGuided.ts`) owns only the phase, memory writes and timers, and has no fixing logic of its own. It sits on `useScan` and hands the chat a bridge from `chat-bridge.ts`. `runFix.ts` calls `previewFix` and `applyFix`, `runBatch.ts` calls `previewBatch` and `applyBatch`, `runShow.ts` calls `startWatch`, and `runPermission.ts` opens the Full Disk Access flow. The plan is rebuilt from the latest report after every recheck with the frozen `freeFixes`, so a fix made on the expert screens shows in the panel on return.

## Adding a collector section

A section is a change to the contract on both sides. Do it in this order.

1. Core types. In `packages/core/src/domain/system-state.ts`, add the data interface and a `Section<T>` field to `SystemStateSections`, and append the key to `SECTION_KEYS`. Values are booleans, enums, counts, versions, ports, process names and config paths. Mark display-only strings with a comment. Use `null` for a concept absent on another OS, `Tri` for a setting whose absence means the OS default.
2. Update every fixture in `packages/core/src/fixtures/` and the `assertSystemState` guard. `all-unavailable` must carry the new section as `unavailable`; `windows-minimal` as `not_supported_on_os` unless Windows has the concept.
3. Rust mirror. Add the struct to `apps/desktop/src-tauri/src/state.rs` with `#[serde(rename_all = "camelCase")]`. Field names and nullability must match the TypeScript exactly.
4. Collector. Create `collect/macos/<name>.rs` with one `collect() -> Section<T>` and one or more pure `parse_*(&str) -> Result<T, ParseError>` functions with no I/O. If a new binary is needed, add it to `enum Bin` in `exec.rs` with its absolute path, verified on the machine. Map every error to an `UnavailableReason` using the table in `docs/DESIGN.md` section 8. Never return command output in `detail`.
5. Register the module in `collect/mod.rs` so `collect_all` and `collect_section` know it, and emit the `scan:progress` event for it.
6. Capture real output into `apps/desktop/src-tauri/tests/fixtures/<name>.txt`, verbatim, and write parser tests for every output variant including the failures.
7. Run `pnpm --filter @talos/core fixtures:emit` then `cargo test`. The round-trip test now covers the new section.
8. UI: add the progress label (`SECTION_LABELS` in `app/labels.ts`, `GUIDED_SECTION_LABELS` in `guided/copy.ts`; the diagnosing panel, `checkup/DiagnosingBody.tsx`, reads them) and, if the section can be `needs_full_disk_access` or `needs_automation_permission`, the permission mapping for the "Couldn't check" group.
9. Then write the rules that read it.

## The contract between Rust and core

The shape is `SystemState` in `packages/core/src/domain/system-state.ts`. Rust is a mirror, not a source.

- JSON keys are camelCase, exactly as in the TypeScript.
- `Section<T>` is `{ "status": "ok", "data": ... }` or `{ "status": "unavailable", "reason": ..., "detail": string | null }`. `reason` is one of the nine `UnavailableReason` strings.
- `SECTION_KEYS` is the order for the progress UI, the fixtures and the Rust contract test.
- The TypeScript fixtures are the source. `pnpm --filter @talos/core fixtures:emit` writes them to `packages/core/fixtures/*.json`. `cargo test` deserialises every file into `state::SystemState` and re-serialises; the result must equal the input after key sorting. A field added on one side only fails this test.
- On the way in, `assertSystemState` (`packages/core/src/domain/system-state.guard.ts`) checks the JSON before it enters core. A missing section or an unknown reason fails the scan with `schema_mismatch` rather than reaching a rule.

Tauri commands. The Rust side defines them, the TypeScript side calls them with `invoke` from `@tauri-apps/api/core`. Argument names are single lowercase words so Tauri's camelCase conversion cannot bite.

```
collect_system_state() -> SystemState        emits "scan:progress" { key, status: "started" | "ok" | "unavailable" }
collect_section({ key }) -> Section          rejects with "cancelled"
cancel_scan() -> void                        the running scan and recheck reject with "cancelled"
cancel_section() -> void                     the running recheck rejects with "cancelled"; the scan goes on
check_capabilities() -> { fullDiskAccess: boolean | null, automation: "granted" | "denied" | "not_determined" | null }
open_settings_pane({ pane }) -> void         pane is a SettingsPane string (now including "apple_intelligence"); Rust maps it to a URL
fix_preview({ rule, choice }) -> FixPlan     builds and stores a plan for 5 min; rejects with not_in_catalog, invalid_choice or invalid_input
fix_apply({ plan, passphrase? }) -> FixOutcome   emits "fix:status" { planId, phase, step, of }; see below for the two error channels
fix_preview_batch({ rules }) -> BatchPlanWire   v0.3: one plan for several batchable rules; rejects with invalid_choice or not_in_catalog; stored for 5 min
fix_apply_batch({ plan }) -> BatchOutcome    v0.3: one dialog for the admin items, then the user-level items; rejects plan_expired or busy; "fix:status" carries item for the user-level phase
fix_cancel({ plan }) -> void                 sets the cancel flag: a user-level child is killed, an admin launch already running finishes and the next is skipped, macOS's dialog stays until answered; works on a batch id
fix_reveal({ rule, choice }) -> void         Finder reveal for 023, 024 and 031 after the same validation
open_buy_page() -> void                      fixed URL chosen in Rust
app_restart() -> void                        AppHandle::restart, for the Full Disk Access continuation
ai_availability({ fresh }) -> AiAvailability
ai_generate({ request }) -> void             emits "ai:stream" events; see DESIGN-V02.md section 4
ai_cancel({ id }) -> void
secret_get({ name }) / secret_set({ name, value }) / secret_delete({ name })
report_save_last({ report }) / report_load_last()
brief_load() / brief_save({ brief }) / brief_clear()   last-brief.json next to the report, mode 0600; save takes one object of at most 16 KiB
license_read() / license_write({ key }) / license_delete()
```

Errors are strings. `fix_apply` has two failure channels: errors found before anything runs (`plan_expired`, `not_in_catalog`, `invalid_choice`, `invalid_input`, `busy`, `precondition_changed`) reject the invoke with the `FixError` string; errors from the run itself (`cancelled`, `wrong_password`, `command_failed`, `timeout`) resolve with `{ ok: false, error, step }`. The `TauriFixAdapter` folds both into one `FixOutcome`. Only one plan runs at a time.

The v0.1 browser assistant command is gone. The fix and AI contracts, the `FixChoice` wire shape and the `ai:stream` event are in DESIGN-V02.md sections 4, 5 and 8. The batch wire shapes (`BatchPlanWire`, `BatchOutcome`) and the `item` field are in DESIGN-V03.md section 3.

## TCC permissions in development

Two optional permissions. Denying either marks the related rule `unknown`; it never raises the score.

Full Disk Access. Needed to list Chrome, Brave, Edge, Arc and Firefox extension directories (and for the capability probe). macOS attributes a command-line process to the app that launched it, so for `cargo run --example talos-collect` and `pnpm desktop` grant Full Disk Access to the terminal you run them from (Terminal, iTerm2, or your editor) under System Settings > Privacy & Security > Full Disk Access. For a built `.app`, grant it to the app itself. Without it, the `browsers` section reports `needs_full_disk_access` for Chrome-family browsers and Firefox, and rule 028 is `unknown`. That is the expected dev-machine fixture outcome.

Automation. The login-items collector asks System Events for the list of login items through `osascript`. The first run prompts "Terminal would like to control System Events". Approve it. A denial gives error -1743, which the collector maps to `needs_automation_permission`. If the prompt is left unanswered, `osascript` is killed after 45 s and the section is `timeout` with detail `osascript: no answer to the Automation prompt`. Manage it under Privacy & Security > Automation. The built app needs `NSAppleEventsUsageDescription` in its `Info.plist` (`apps/desktop/src-tauri/Info.plist`), otherwise macOS denies without prompting.

To test the denied paths again:

```sh
tccutil reset SystemPolicyAllFiles com.apple.Terminal
tccutil reset AppleEvents com.apple.Terminal
```

Use `si.taloslabs.desktop` instead of `com.apple.Terminal` for the app bundle.

The app also probes the Automation grant without prompting (`automation.rs`, `AEDeterminePermissionToAutomateTarget` against System Events) so the permission card can tell "not asked yet" from "denied". When System Events is not running the probe answers `null` and the collector result is used instead. The flow is in DESIGN-V02.md section 6.

Apple Intelligence is a third, optional dependency for the AI card only. The helper reports `device_not_eligible`, `apple_intelligence_not_enabled`, `model_not_ready` or `available`; the card has copy for each and a button that opens the Apple Intelligence pane. Developer builds with the model still downloading see `model_not_ready`; that is expected.

Grants are tied to the code signature. An unsigned dev build may lose its grants after a rebuild, which is why granting them to the terminal is easier during development.

Why the Full Disk Access list shows no Talos Labs row under `pnpm desktop`, and why "orbit" is not it: "orbit" is another app on the Mac, unrelated to this one. macOS credits a TCC grant to the responsible app, the one that launched the process, so the bare `target/debug/talos-desktop` binary is attributed to Terminal (or iTerm2, or your editor) and never gets a row of its own. Granting Full Disk Access to Terminal extends the grant to everything Terminal runs, this app included. The bundle is different: `pnpm desktop:app` (in apps/desktop; `tauri build --debug --bundles app`, the sidecar built first by `beforeBuildCommand`, then `open` on the `.app`) runs as "Talos Labs" with its own row, which the Settings pane names as "Listed as Talos Labs." The bundle is unsigned, so it may lose its grant after a rebuild and need the switch flipped again.

## Network sections in development builds

On macOS 27.0.1, `netstat -anv -p tcp` run from an ad-hoc signed binary (a `cargo build` output, `pnpm desktop`, an unsigned CI build) returns an empty socket table, while the same command from a shell or a Developer ID signed process lists every listener. The `listeners` section is then `permission_denied` with detail `netstat: empty socket table`, `remoteAccess` and `fileSharing` carry `shared: listeners`, and rules 018 to 022 show as Couldn't check. Reproduce with `./target/debug/talos-collect --section listeners` next to `/usr/sbin/netstat -anv -p tcp | grep -c LISTEN` in the same shell. A Developer ID signed build is expected to fix it; that has not been verified, so check these three sections on the first signed build. The same limit means the in-app fixes for rules 019 to 022 cannot be seen to pass under `pnpm desktop`: the recheck after Apply comes back `unreadable`. The demo build fakes those rechecks, which is why the QA harness runs against it.

## What looks different under pnpm desktop

`pnpm desktop` runs the unbundled, ad-hoc signed `apps/desktop/src-tauri/target/debug/talos-desktop` from a terminal. These parts differ from the signed bundle a customer runs. None of them is a defect in the app.

- No socket table. macOS hides it from an ad-hoc signed binary (section above), so Open network ports and File sharing read Couldn't check, and remote access can too. File sharing lists the shares without the socket table since 65b0617, but TL-MAC-022 still reads Couldn't check. The Full check-up shows "Network checks are unavailable in this build". The home names the count in one line, "I couldn't check {n} things. See which.", and the link scrolls to the Full check-up's Couldn't check card. The count depends on the Mac: on a real dev build remote access (019 to 021) may be hidden too, and TL-MAC-028 is unknown when the terminal has no Full Disk Access. The demo reproduces the case with `fixture=unsigned-build` (packages/core/fixtures/unsigned-build.json), which models only TL-MAC-018 and TL-MAC-022 as `permission_denied`, plus TL-MAC-028 as `needs_full_disk_access`.
- Full Disk Access is credited to the app that launched the binary: Terminal, iTerm2 or the editor. Talos Labs gets no row of its own (section "TCC permissions in development").
- Developer mode draws parts a customer never sees: the call counter under the chat ("Calls this check-up: {n}") and the recipe JSON block. Since 2026-10-20 the JSON block is drawn only under a recipe chat card whose run list is not empty, closed by default, and never on the home panel.
- The login item follows the running executable, so with the watch on it points at `target/debug/talos-desktop`. A login launch then runs whatever was last built there, and it fails once `target/` is cleaned.
- Every admin fix starts through the `AS_ROOT` chain in `src-tauri/src/fix/admin_authorization.rs` (f87ba79): `chroot -u root -g wheel / /usr/bin/env -i PATH=... <tool> <args>`, so the tool runs as full root. The chain has no unit tests and has not been run on a real Mac. Keeping it is the owner's decision (TASKS row 47).
- Notifications come from tauri-plugin-notification without the bundle's identity, so macOS does not show them as Talos Labs. Until a signed build they arrive under Terminal's name (TASKS, standing items). I did not check which sender name macOS 27 shows for iTerm2 or an editor.
- The webview origin is the dev server, `http://localhost:1420`, not the bundle's. localStorage is therefore a separate store from the bundled app's: the settings, the guided memory and the continue note. A rule put off under `pnpm desktop` is not put off under `pnpm desktop:app`.

## Only on a real Mac

These cannot be covered by `pnpm test`, `cargo test` or the demo build. Check them by hand on a Mac before a release, and never from a test that runs on your own machine without meaning to. The full list is DESIGN-V02.md section 9, "Only on a real Mac".

- Window chrome: the vibrancy, traffic-light placement, drag region and inactive state; the Cmd+, menu item.
- The native administrator dialog under Authorization Services: its wording from the dev binary, the unsigned bundle and a signed build, a second admin fix within the 290 s clock showing no dialog and one after it showing one (`probe_real_dialog` and `probe_root_environment`, docs/DESIGN-ADMIN-DIALOG.md section 11). A cancel while the dialog is open runs nothing.
- Each admin command in `FIX_CATALOG` applied and rechecked, including `launchctl bootout` exit 3 as root, and `sharing -e` on a real share.
- The pty path with real `ssh-keygen -p` on OpenSSH, PEM and PKCS#8 keys.
- The Full Disk Access grant, the Quit & Reopen prompt from System Settings, and the relaunch continuation. `AEDeterminePermissionToAutomateTarget` before and after granting Automation.
- The four FoundationModels availability states, guided generation output shape, the real context-window limit, guardrail refusals, and the Apple Intelligence settings URL.
- Sidecar signing and notarisation; the signed-build socket table; `reveal_item_in_dir` on hidden dotfiles.

Added by v0.3 (DESIGN-V03.md section 8, "Only on a real Mac"):

- The admin-osascript fallback build only: the batch script under `do shell script with administrator privileges`: whether `without altering line endings` is honoured, whether the `R` marker lines come back in order when every command is silenced, and the exact stderr for cancel and wrong password on a multi-line script (expected unchanged from v0.2, not proven).
- Each admin fix inside a batch, including `launchctl bootout` exit 3 as root. `fix_cancel` during the dialog on a batch, confirming nothing ran.
- The FileVault watcher: whether `fdesetup status` reads On before encryption finishes, and whether turning FileVault on from Settings asks for a logout on macOS 27 (unknown; the step copy says "may restart").
- The pending-update restart and `pendingRestart` clearing on the next launch. The 10 min watcher cap with System Settings still open.
- The Full Disk Access "Quit & Reopen" path landing back in the guide with `talos.continue` written at open time.
- VoiceOver reading of the status region and the auto-advance announcement.
- The unsigned-build socket table still makes 019 to 022 rechecks `unreadable` under `tauri dev`, so a batch holding them shows the "could not check it" row on a dev build; the pass state needs a signed build.


## File checker and embedded local runtime

The file checker uses a separate ClamAV installation. On this development Mac it was installed with `brew install clamav`. No ClamAV service is enabled by Talos. Open Settings, Watch, Check files and update the detection rules before scanning. Rule updates use the official mirror. Monitoring is off until explicitly enabled and pauses with the menu bar watch. It scans Downloads only. Folder checks are bounded and report gaps.

`pnpm sidecar:build` now builds both native helpers. The local runtime build needs git, CMake, Xcode and network access for the pinned upstream source on its first run. Its cache stays under `src-tauri/target-check/local-runtime`. `TAURI_ENV_TARGET_TRIPLE=universal-apple-darwin sh local-ai/build.sh` builds both architectures. Portable CPU flags prevent a build-Mac instruction requirement from reaching other Macs. App builds include both runtime and dependency notices.

The weights are not bundled. Settings, Your AI, Downloaded local AI offers Qwen3.5 2B (1.28 GB) and 4B (2.74 GB). Each download needs confirmation. Use selects the verified native model and the local provider. Downloading does not select either. Weights stay under app data, outside the signed bundle. Setup enforces the compiled revision, size and hash. Apple Intelligence remains a separate provider. Both Qwen models are experimental and do not change scanner outcomes.

File monitoring can use all Downloads or a chosen subfolder. Turn monitoring off before changing its folder. The picker is native. Paths outside Downloads and linked folders are refused. Incident actions yield only the monitor's scan and hold new background checks for ten seconds. Other foreground jobs are not cancelled. Program previews accept an incident ID and return an expiring plan ID. The confirmed action accepts only that plan ID. It uses macOS audit-token signals, never a webview PID or command.

For native QA, use only disposable inputs. From `apps/desktop/src-tauri`:

```sh
CARGO_TARGET_DIR=target-check cargo run --example talos-protection-smoke -- --run /path/to/official/clamav/database
CARGO_TARGET_DIR=target-check cargo run --example talos-local-smoke -- --run /path/to/pinned/model.gguf /path/to/synthetic/requests.json
CARGO_TARGET_DIR=target-check cargo run --example talos-local-smoke -- --run /path/to/pinned/4b/model.gguf /path/to/synthetic/requests.json qwen_4b
CARGO_TARGET_DIR=target-check cargo test --test protection_process_response
```

The protection example creates and removes a scratch home. It tests FSEvents, official ClamAV EICAR detection, incomplete coverage, persistence and verified move/restore. EICAR tests plumbing and is not a malware efficacy benchmark. The model example also uses scratch app data and fixed synthetic requests. Never substitute real user content for these fixtures.

`qa/local-protection.ts` exercises confirmed file actions, monitoring switches and optional model setup in Chrome or WebKit at 900, 1100 and 1512 px, in both colour schemes. It runs axe and checks browser errors. Browser fixtures do not establish native detection or inference.

## Software advisory checks

Native inventory, matching, upstream parsers and the emergency catalog are in `src-tauri/src/advisories/`. The React port and software review panel are in `src/advisories/`. Deterministic findings are separate from `SystemState`, the CIS score and explanation payloads. Keep new product sources and inventory paths native and fixed. Add new project scope only through the native picker.

Use `cargo test --lib advisories::` for version boundaries, metadata safety and persistence. `cargo run --example talos-advisories -- --update` downloads public upstream data into a private temporary folder, checks local metadata and prints counts and advisory IDs. It removes its temporary records and does not change the app's records. `pnpm exec tsx qa/advisories.ts` from `apps/desktop` checks the review flow, stale refresh, partial evidence, layouts and accessibility in the browser demo. Demo fixtures are `advisories=affected` and `advisories=partial`.

The initial inventory supports Homebrew and standard Node/PHP headers, nvm, Volta, fnm, user Python packages and selected project environments. It does not read lockfiles, run package managers, inspect containers, test certificate stores or connect to remote hosts. Current-version and backport applicability require vendor review. A new malicious-release indicator requires a reviewed catalog change. Every added indicator needs its primary source, version/hash evidence and a review date.

### Internet threat watch

`advisories/research.rs` owns opt-in settings, scheduling, provider calls, citation provenance, local name correlation, notification history and private persistence. `research_inventory.rs` discovers arbitrary app, Homebrew, Python and selected npm-lockfile product names. `research-instructions.txt` and `research-schema.json` define the native research task. `src/advisories/ThreatWatch.tsx` shows research separately from local version evidence. The research provider setting is independent of the explanation provider.

Research is default-off. Background attempts run every six hours while the app remains alive. Followed public product names are always included; detected names rotate in batches of 60. A failure or unsupported web tool keeps the last report and real timestamp. No provider fallback substitutes a memory-only answer. The model is instructed to use primary sources. Native validation checks citation provenance and structure, not the truth of every claim. Do not convert AI-written ranges or product-name matches into confirmed vulnerability findings.

Run `cargo test --lib advisories` and `pnpm exec vitest run src/advisories`. The ignored native test `live_claude_research_returns_current_tool_grounded_sources` makes one live call through an existing Talos Claude connection using public synthetic product names. Run it only when that sign-in is available. A disconnected account fails before generation. It prints counts only. `pnpm exec tsx qa/advisories.ts` includes the general research preview, opt-in, followed services, source review, responsive layouts and axe checks. Preview data never establishes live provider support.
