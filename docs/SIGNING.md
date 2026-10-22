# Signing and notarisation (macOS)

Status, 2026-10-22: an optimized universal QA app and DMG have been built with ad hoc signing, hardened runtime and the configured entitlements. Bundle verification and DMG layout checks pass. No Developer ID identity is available to the build, and notarisation credentials have not been configured. Gatekeeper rejects the QA artifact. It must not be distributed. `ci.yml` runs checks without release signing; `release.yml` will sign, notarise and draft a release once the owner supplies the secrets (section "CI"). That workflow has not run. See V1-VERIFICATION.md for the evidence.

## Why an unsigned security tool will not be trusted

Talos Labs asks for Full Disk Access and Automation. V1 runs five fixes with the user's permissions. Changes that need administrator access open System Settings or come with written steps. macOS and the user both decide whether to grant that by looking at who signed the app.

- Gatekeeper refuses unsigned and un-notarised apps downloaded from the internet. Since macOS 15 there is no Control-click Open override; the user has to find "Open Anyway" in Privacy & Security, which most people will not do, and should not do, for a tool that then asks for Full Disk Access.
- A security tool that asks for broad permissions while unsigned looks exactly like malware. The user has no way to check who made it.
- TCC grants are tied to the code signature. Ad-hoc signatures change on every build, so an unsigned build can lose its permissions after a rebuild.
- Notarisation means Apple scanned the binary and the hardened runtime is on. A stapled ticket lets Gatekeeper verify that offline.
- The kernel withholds the TCP socket table from ad-hoc signed processes, so an unsigned build cannot check listeners, remote access or file sharing (`docs/notes/socket-table-signing.md`).

## Certificate

Type: Developer ID Application. Not "Apple Development" (development only) and not "Mac App Distribution" (App Store only). It needs a paid Apple Developer Program membership. Apple's current instructions require the Account Holder to create this certificate. The separate cloud-managed route can grant access to admins; it is not the local keychain and `.p12` route used here. Source: [Apple's Developer ID instructions](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/).

### First certificate on this Mac

Owner decision, 2026-10-22: incorporate **Talos Labs Technologies Ltd** in England and Wales and enrol it in the Apple Developer Program as an Organization. The owner has no existing business or paid Apple Developer membership. Incorporation and enrolment have not started. The owner selected England and Wales as the registration jurisdiction. The registered office remains open. The owner expects a possible move back to Belgium in one to three years; the tax and accounting implications need assessment before that move. The name is selected, not reserved or trademark-cleared. Apple lists the program fee as USD 99 per year, with local pricing shown during enrolment. The owner completes identity verification, agreements and payment. Source: [Apple enrolment requirements](https://developer.apple.com/help/account/membership/program-enrollment/).

Xcode 26.6 is installed. Complete the company setup below before creating the certificate. The membership and signing identity must identify the legal publisher.

### Organization setup before the certificate

1. Use the owner-selected name **Talos Labs Technologies Ltd**. The [Companies House name checker](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Labs+Technologies+Ltd) returned no exact match on 2026-10-22. Recheck when filing. The shorter TALOS LABS LTD is already registered as [16239167](https://find-and-update.company-information.service.gov.uk/company/16239167). Product-brand rights and the Cisco Talos overlap remain open in DISTRIBUTION.md. Selecting this company name does not settle those questions. Source: [company-name rules](https://www.gov.uk/limited-company-formation/choose-company-name).
2. Use the owner-selected jurisdiction, England and Wales, and choose an appropriate registered office in England or Wales. This address is public. If using an accountant's or agent's address, obtain their permission and arrange receipt of official post before filing. A PO Box alone is not permitted. Source: [registered-office requirements](https://www.gov.uk/limited-company-formation/company-address).
3. Prepare the directors, shareholders, people with significant control, share structure, SIC code and articles. Complete Companies House identity verification as required. The owner or an appointed formation agent submits the application. Online incorporation currently costs GBP 100. Obtain the certificate of incorporation and company number. Source: [Companies House registration](https://www.gov.uk/limited-company-formation/register-your-company), checked 2026-10-22.
4. Look up the new company's D-U-N-S record through Apple. If absent, request the free number using the company's legal name and actual headquarters/contact details. Apple advises allowing up to five business days for D&B and up to two more for the information to reach Apple. Source: [Apple D-U-N-S guidance](https://developer.apple.com/help/account/membership/D-U-N-S/).
5. Prepare a company-domain work email and a functional public website that identifies the company. Enrol as an Organization, using an Apple Account with two-factor authentication. The owner/founder needs authority to bind the company. Apple verifies the entity before the membership agreement and payment. Source: [Organization requirements](https://developer.apple.com/help/account/membership/program-enrollment/).
6. After membership is active, create the Developer ID Application certificate as the Account Holder using the procedure below. Record the company's Team ID and configure notarisation. The company details must also be used consistently for Creem verification, the app licence and the shop legal pages. The legal text stays draft until the company exists and its details are approved.

### Create the certificate after enrolment

The manual route keeps the private key in this Mac's login keychain:

1. With the Organization membership active, sign in as its Account Holder.
2. Open Keychain Access. Choose Keychain Access > Certificate Assistant > Request a Certificate from a Certificate Authority. Enter the account email and a key name such as "Talos Developer ID". Leave CA Email Address empty. Choose "Saved to disk". This creates the private key and a public certificate signing request (CSR). Source: [Apple's CSR instructions](https://developer.apple.com/help/account/certificates/create-a-certificate-signing-request/).
3. In [Certificates, Identifiers & Profiles](https://developer.apple.com/account/resources/certificates/list), choose Certificates > + > Developer ID Application. Upload the CSR, continue and download the `.cer` file. Developer ID Installer is for installer packages; this app uses an app bundle and DMG.
4. Double-click the `.cer` on this same Mac. In Keychain Access > login > My Certificates, expand the Developer ID Application entry and confirm it has a private key. A certificate downloaded without its matching private key cannot sign a build.
5. Confirm it is visible:

   ```sh
   security find-identity -v -p codesigning
   # 1) ABCD... "Developer ID Application: Your Name (TEAMID)"
   ```

The quoted name is the signing identity. The ten-character code in brackets is the team id.

Back up the certificate with its private key as a password-protected `.p12`. Keep it separate from `~/.talos/signing.key`, which signs customer licences and is covered by KEY-BACKUP.md. For CI, base64-encode the `.p12` and store the string and its password as repository secrets. Never commit the `.p12` or send private keys and passwords in chat.

Notarisation also needs one credential set from the table below. With the Apple ID route, the owner creates an app-specific password in their Apple Account and stores it in their vault. The Apple Account password itself is not a build credential. Once the identity and notarisation credentials are available, build and verify locally before configuring CI.

## Environment variables

Tauri 2 reads these during `tauri build`. Names verified on 2026-10-15 against https://tauri.app/distribute/sign/macos/ and the installed `@tauri-apps/cli` 2.12.3, and again on 2026-10-19 against the source of the crates that CLI bundles: `tauri-cli` 2.12.3 (`src/interface/rust.rs`), `tauri-bundler` 2.10.3 (`src/bundle/macos/sign.rs`, `app.rs`) and `tauri-macos-sign` 2.4.2. The bundler is not in `src-tauri/Cargo.lock`; it ships inside the CLI.

Signing:

| Variable | Meaning |
|---|---|
| `APPLE_SIGNING_IDENTITY` | The identity name, for example `Developer ID Application: Your Name (TEAMID)`. Read by the CLI; it wins over `bundle.macOS.signingIdentity`. `-` signs ad-hoc with the hardened runtime and the entitlements. |
| `APPLE_CERTIFICATE` | Base64 of the `.p12`. CI only. Tauri imports it into a temporary keychain with a password it generates (the 2.12.3 CLI reads no `KEYCHAIN_PASSWORD`) and infers the identity from it. When `APPLE_SIGNING_IDENTITY` is also set, the certificate's name must contain it or the build stops. |
| `APPLE_CERTIFICATE_PASSWORD` | Password of the `.p12`. Read only together with `APPLE_CERTIFICATE`. |
| `APPLE_PROVIDER_SHORT_NAME` | Only when the Apple ID belongs to more than one team. Wins over `bundle.macOS.providerShortName`. |

Notarisation, with either an Apple ID or an App Store Connect API key. The Apple ID set is tried first:

| Variable | Meaning |
|---|---|
| `APPLE_ID` | Apple account email. |
| `APPLE_PASSWORD` | An app-specific password generated at account.apple.com, not the account password. |
| `APPLE_TEAM_ID` | The team id. `APPLE_ID` and `APPLE_PASSWORD` without it stop the build with an error. |
| `APPLE_API_ISSUER` | Issuer id from App Store Connect > Integrations > API keys. |
| `APPLE_API_KEY` | Key id from the same table. |
| `APPLE_API_KEY_PATH` | Path to the downloaded `.p8` private key. Optional: without it Tauri looks for `AuthKey_<APPLE_API_KEY>.p8` in `./private_keys`, `~/private_keys`, `~/.private_keys` and `~/.appstoreconnect/private_keys`. |

`pnpm desktop:build` and `pnpm desktop:app` use `apps/desktop/scripts/build-app.sh`. On macOS, the script sets `APPLE_SIGNING_IDENTITY=-` only when neither `APPLE_SIGNING_IDENTITY` nor `APPLE_CERTIFICATE` is set. This seals local app bundles, including the icon and helper, with the hardened runtime and entitlements. An explicit identity or an imported release certificate keeps Tauri's normal signing path. With no notarisation credentials, Tauri signs and skips notarisation with a warning.

Calling `pnpm --filter @talos/desktop tauri build` directly bypasses this fallback. With no identity, no certificate and `signingIdentity` null, Tauri does not call `codesign`. The executable keeps its linker signature, but the app bundle has no resource seal. `codesign --verify --strict` then fails. macOS may list the executable as `talos-desktop` with a generic icon. `pnpm desktop` remains an unbundled development process.

### Install a local build and grant Full Disk Access

From the repository root:

```sh
pnpm desktop:build --bundles app
codesign --verify --deep --strict "apps/desktop/src-tauri/target/release/bundle/macos/Talos Labs.app"
open "apps/desktop/src-tauri/target/release/bundle/macos"
```

Quit Talos through its menu bar menu. Closing the window leaves the watch running. Drag the new `Talos Labs.app` into Applications and replace the old copy. Open that copy from Applications.

In System Settings > Privacy & Security > Full Disk Access, use **+** to select `/Applications/Talos Labs.app`, then turn it on. Select the whole app, not `Contents/MacOS/talos-desktop` or an older build in the repository. Remove an obsolete `talos-desktop` row if it points to the old build. Accept macOS's Quit & Reopen prompt, or return to Talos and choose **Quit and reopen**. Talos offers this action after ten seconds even if the webview misses the native focus event. The action does not claim the grant succeeded. A new process probes access again.

The bundle already includes the Mineral spiral at `Contents/Resources/icon.icns`, referenced by `CFBundleIconFile`. Selecting the complete bundle gives macOS the app name and icon. Check their appearance in System Settings after adding it. A local ad-hoc signature is not a Developer ID identity. Rebuilding changes its code hash and may invalidate an earlier Full Disk Access grant. Grant access to the replacement again. Network socket checks still need Developer ID signing; Full Disk Access does not remove that limit.

## tauri.conf.json

The keys that matter, as committed in `apps/desktop/src-tauri/tauri.conf.json`. Defaults are from the config schema shipped with the installed CLI.

```json
"version": "../package.json",
"build": {
  "beforeBuildCommand": "pnpm build && sh sidecar/build.sh"
},
"bundle": {
  "externalBin": ["binaries/talos-ai"],
  "macOS": {
    "minimumSystemVersion": "26.0",
    "hardenedRuntime": true,
    "entitlements": "Entitlements.plist",
    "signingIdentity": null,
    "dmg": {
      "background": "assets/dmg-background.png",
      "windowSize": { "width": 660, "height": 400 },
      "appPosition": { "x": 180, "y": 236 },
      "applicationFolderPosition": { "x": 480, "y": 236 }
    }
  }
}
```

- `version`: a path to `apps/desktop/package.json`, which is the one version source. Tauri 2 accepts a semver string or a path to a `package.json` with a `version` field (`tauri-utils` 2.10.2, `PackageVersion`); the CLI and the codegen both resolve the path from the folder of `tauri.conf.json`. `apps/desktop/src-tauri/Cargo.toml` must carry the same version, because the collectors and the journal export read `CARGO_PKG_VERSION`. Bump both together.
- `externalBin`: the `talos-ai` helper (DESIGN-V02.md section 4, "Build and bundling"). Tauri looks for `src-tauri/binaries/talos-ai-<target triple>`, copies it into `Contents/MacOS/talos-ai` and signs it with the same identity, hardened runtime and entitlements file as the app (the bundler hands every sign target the one file). FoundationModels needs no entitlement. `beforeBuildCommand` runs the sidecar build so the files exist; `pnpm --filter @talos/desktop sidecar:build` is the same script for CI and for a fresh clone.
- `minimumSystemVersion`: `26.0`. FoundationModels and the catalog's Settings paths need macOS 26; the collector commands and fix commands were verified on macOS 26 and 27 (`docs/RULES.md`). Tauri writes it into `LSMinimumSystemVersion`, so an older Mac refuses to open the app rather than failing inside it.
- `hardenedRuntime`: `true`, also the default. Notarisation requires it. Leave it on. It only takes effect when Tauri signs.
- `entitlements`: `Entitlements.plist`, relative to `src-tauri/` (the CLI runs the bundler from there). One key; see the table below.
- `signingIdentity`: `null`. The identity comes from `APPLE_SIGNING_IDENTITY` or `APPLE_CERTIFICATE`, so the repo carries no team-specific value. The build scripts supply `-` for local macOS builds when both variables are absent. Direct `tauri build` calls bypass that fallback.
- `providerShortName`: not set; `APPLE_PROVIDER_SHORT_NAME` covers the case of an Apple ID in more than one team.
- `dmg.background`: `apps/desktop/src-tauri/assets/dmg-background.png`, the Mineral installer background, copied from `apps/desktop/brand/mineral/installer/` and rendered from the 660 x 400 `dmg-background.svg` there. The PNG is 1320 x 800 pixels, a 2x asset. Its `pHYs` chunk says 144 DPI so Finder draws it at 660 x 400 points; the brand copy says 72 DPI and would draw at 1320 x 800 points, a quarter of it visible. If the PNG is copied again, set the DPI again (`sips -s dpiWidth 144 -s dpiHeight 144`, then check the pixels did not change). Tauri accepts only PNG, JPG or GIF here, so a two-resolution TIFF is not an option.
- `dmg.windowSize`: 660 x 400 points, the background's point size. These are the Finder window's bounds; if Finder counts its title bar inside them, the bottom strip of the wave is cut, not the arrow or the icons. Check on the first DMG.
- `dmg.appPosition` and `dmg.applicationFolderPosition`: icon centres in points from the top-left of the window. The background marks one spot: the arrow, drawn from x 272 to 388 at y 236 in the SVG (544 to 776 at y 472 in the PNG). The two icons sit either side of it at y 236, 150 points from the centre line x 330 (the title and the subtitle are centred on it): the app at x 180, Applications at x 480. At the bundle script's default icon size of 128 points that leaves 28 points between each icon and the arrow's ends. The bundler passes no `--icon-size`.
- `Info.plist`: a file at `apps/desktop/src-tauri/Info.plist` is merged into the bundle. It must carry `NSAppleEventsUsageDescription`, otherwise macOS denies the login-items collector without prompting.

`apps/desktop/src-tauri/Entitlements.plist`, every key and why:

| Key | Value | Why |
|---|---|---|
| `com.apple.security.automation.apple-events` | `true` | The login-items collector runs `/usr/bin/osascript` with `tell application "System Events" to get the name of every login item` (`src/collect/macos/login_items.rs`). TCC treats the app as the responsible process for that child, and under the hardened runtime macOS refuses the Apple event without showing the Automation prompt unless the app carries this key. V1 has no administrator-command backend. |

Not added, and why:

- No JIT, unsigned-executable-memory or library-validation exception. The app binary links only `/System/Library` and `/usr/lib` (checked with `otool -L` on the debug binary and on `talos-ai`). The WebView's JavaScript JIT runs in WebKit's own `WebContent` process under Apple's signature, not in the app.
- Nothing for the Claude Code child. `claude` is a separate executable that runs under its own signature and entitlements; the app's hardened runtime does not reach a child's code. The app checks that signature before it runs it (`src/ai/claude_code.rs`).
- Nothing for `talos-ai`. FoundationModels needs no entitlement. The helper receives the apple-events key too, because the bundler signs every target with the one file; it sends no Apple events, so the key is unused there.
- No sandbox keys (`com.apple.security.network.client` and the like). The app is not sandboxed, so outbound HTTPS, the login keychain (the `keyring` crate's legacy keychain store), notifications, the save panel and the LaunchAgent for start at login need none.
- Nothing for an administrator dialog: V1 has no privileged path. The post-V1 helper is designed separately in DESIGN-ADMIN-HELPER.md.
- No `com.apple.security.get-task-allow`. Tauri does not add it, and notarisation refuses it.

`bundle.targets` is `all` in the scaffold. For macOS distribution `app` and `dmg` are enough: `pnpm desktop:build --bundles app,dmg`. Do not put `--` before the flag: Tauri treats everything after `--` as arguments for `cargo build`, which rejects `--bundles`.

## Universal build

The app ships as one universal binary for Apple silicon and Intel. Both Rust targets must be installed on the build machine:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

`pnpm --filter @talos/desktop sidecar:build` writes three helper files, `talos-ai-aarch64-apple-darwin`, `talos-ai-x86_64-apple-darwin` and the `lipo` output `talos-ai-universal-apple-darwin`. `tauri build --target universal-apple-darwin` appends that triple to the `externalBin` entry and picks the `lipo` file; a `tauri build` without `--target` picks the host file and produces a single-architecture app. Releases always pass the target.

## Flow

Release checklist, from the repository root on the build Mac:

1. Open the admin panel's Licences > Revoked page, press "Copy revoked.ts" and paste it over `apps/desktop/src/license/revoked.ts`, so refunded and leaked keys stop validating in this release (docs/LICENSING.md, "Revocation").
2. Set the version in `apps/desktop/package.json` (the one version source), the root `package.json` and `apps/desktop/src-tauri/Cargo.toml`. `tauri.conf.json` reads the first. Run `cargo check` (with `CARGO_TARGET_DIR=target-check`) so `Cargo.lock` picks up the new version, then `node scripts/check-versions.mjs`. docs/RELEASE.md step 2 has the full step.
3. Install both Rust targets: `rustup target add aarch64-apple-darwin x86_64-apple-darwin`.
4. Export the identity and one set of notarisation credentials. With an Apple ID:

   ```sh
   export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
   export APPLE_ID="you@example.com"
   export APPLE_PASSWORD="xxxx-xxxx-xxxx-xxxx"
   export APPLE_TEAM_ID="TEAMID"
   ```

   Or with an App Store Connect API key (leave `APPLE_ID` unset: the Apple ID set is tried first):

   ```sh
   export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
   export APPLE_API_ISSUER="00000000-0000-0000-0000-000000000000"
   export APPLE_API_KEY="ABCDE12345"
   export APPLE_API_KEY_PATH="$HOME/.appstoreconnect/private_keys/AuthKey_ABCDE12345.p8"
   ```

   On CI, `APPLE_CERTIFICATE` and `APPLE_CERTIFICATE_PASSWORD` replace the keychain identity.

5. Build:

   ```sh
   pnpm desktop:build --target universal-apple-darwin --bundles app,dmg
   ```

   This calls the desktop build script, which forwards the flags to Tauri. No `--` before the flags.

6. Run the checks below, then the by-hand list.

What Tauri does, in order:

1. Runs `beforeBuildCommand` (`pnpm build && sh sidecar/build.sh`) to produce the web assets and the three helper files.
2. Compiles the release binary for both targets and merges them.
3. Assembles `Talos Labs.app` under `apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/macos/`, with the helper at `Contents/MacOS/talos-ai`.
4. Signs the helper, then the app, with `codesign --force -s <identity> --options runtime --entitlements Entitlements.plist`. Tauri 2.10.3 passes no `--timestamp` and relies on codesign's default; if notarisation rejects a signature for a missing secure timestamp, that is the cause.
5. Zips the app with `ditto`, submits it with `xcrun notarytool submit --wait` using the Apple ID or API key variables, and staples the ticket onto the app with `xcrun stapler staple`.
6. Builds `bundle/dmg/Talos Labs_<version>_universal.dmg` from the stapled app and signs the DMG with the same identity. The bundle script lays the window out by driving Finder through AppleScript, so the first DMG build asks to let the terminal control Finder; allow it. When `CI` is set the bundler skips that step unless `TAURI_BUNDLER_DMG_IGNORE_CI=true`; `release.yml` sets it. If a hosted runner refuses Automation (error -1743 in the log), the DMG ships with the plain layout: either accept that or build the DMG on the owner's Mac.
7. Does not notarise or staple the DMG. Do it by hand, with the same credentials:

   ```sh
   cd apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg
   xcrun notarytool submit "Talos Labs_0.1.0_universal.dmg" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_PASSWORD" --wait
   xcrun stapler staple "Talos Labs_0.1.0_universal.dmg"
   ```

   With the API key: `--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER"` in place of the three Apple ID flags.

The first notarisation of a new bundle id can take hours. `tauri build --skip-stapling` submits without waiting; later builds should staple again. `tauri build --no-sign` skips signing for a local test build.

Check the result:

```sh
cd apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/macos
codesign -dv --verbose=2 "Talos Labs.app"                              # Authority=Developer ID Application, flags include runtime, a Timestamp= line
codesign -d --entitlements - "Talos Labs.app"                           # the apple-events key only, no get-task-allow
codesign -dv --verbose=2 "Talos Labs.app/Contents/MacOS/talos-ai"   # same identity and runtime flags as the app
lipo -archs "Talos Labs.app/Contents/MacOS/talos-ai"                  # expect: x86_64 arm64
spctl -a -vv -t install "Talos Labs.app"                               # expect source=Notarized Developer ID
xcrun stapler validate "Talos Labs.app"
```

Then, on the first signed build, open the app and confirm by hand:

- The AI card reaches `available` with the helper running from inside the bundle (Apple Intelligence on, model downloaded). A signed helper that fails here points at a signing or runtime flag problem, not at the model.
- The listeners, remote access and file sharing sections are checked, not "Couldn't check": the signed process gets the full socket table.
- The Automation prompt appears for login items. The five in-app fixes run without an administrator prompt. If the login-items read is denied without a prompt, check the entitlements output above first.
- Open the DMG from `bundle/dmg/`: the background fills the window at its own size, the app icon sits left of the arrow and the Applications link right of it, both on the arrow's line.
- The guided batch contains only user-level fixes. The other changes open System Settings or give manual steps. After a change in a pane, the watcher rechecks it. The signed-build rechecks of rules 019 to 022 must return pass or fail rather than "could not check it".

## CI

Two workflows. Neither publishes anything.

`.github/workflows/ci.yml` runs on every push and pull request and never signs or bundles:

- `check` (macOS): typecheck and tests for every package, the web build, the `talos-ai` helper (`pnpm --filter @talos/desktop sidecar:build`) with the check that the universal file carries both architectures, `cargo test` and `cargo clippy`. CI runners have no Apple Intelligence, so no job talks to the real helper.
- `versions` (Linux): `node scripts/check-versions.mjs`. The root `package.json`, `apps/desktop/package.json` and `apps/desktop/src-tauri/Cargo.toml` must carry the same version, and `tauri.conf.json` must read `"../package.json"` or the same string. On a tag build the tag must be `v<version>`.
- `killswitch` (macOS, one job per flag): with `TALOS_CHATGPT_OFF=1` and then `TALOS_CLAUDE_PLAN_OFF=1`, `cargo check --all-targets` and the kill-switch tests (`cargo test kill_switch`). The helper files are one-line placeholders, so these jobs need no Swift.

`.github/workflows/release.yml` builds the release. It runs on a pushed `v*` tag, or by hand (Run workflow) from a tag:

1. It resolves the ChatGPT choice for this build. On a manual run the `chatgpt` input is required and starts on `choose`, which fails the job, so the owner has to pick `on` or `off`. On a tag push it reads the repository variable `TALOS_RELEASE_CHATGPT_<version with dots as underscores>` (for 1.0.0, `TALOS_RELEASE_CHATGPT_1_0_0`) and fails unless it is `on` or `off`. A variable named per version cannot carry one release's choice over to the next. `off` sets `TALOS_CHATGPT_OFF=1` for the build; `on` leaves it unset, never empty, because `option_env!` reads any value as off.
2. It refuses the placeholder licence public key, runs the typecheck and the tests, runs `scripts/check-versions.mjs` (the tag must equal `v<version>`), builds the helper and checks both slices.
3. It counts the ids in `apps/desktop/src/license/revoked.ts` and prints "Revoked licence ids in this build: N" in the run summary and in the draft notes, so the owner can compare it with the admin panel's Revoked page before publishing (Flow step 1).
4. It runs `pnpm desktop:build --target universal-apple-darwin --bundles app,dmg` with the secrets below. Tauri signs the helper and the app, notarises and staples the app, and signs the DMG. The job stops before building if the certificate, the identity or a full set of notarisation credentials is missing.
5. It notarises the DMG with `xcrun notarytool submit --wait --timeout 4h` and staples it. If the submission does not come back as Accepted, the run summary carries the submission id so the owner can follow it with `xcrun notarytool info <id>` and staple the DMG by hand.
6. It runs the checks from "Flow" above: `codesign` on the app and on `Contents/MacOS/talos-ai`, the entitlements (no `get-task-allow`), `lipo` on both executables, `spctl` on the app and on the DMG (both must say `source=Notarized Developer ID`) and `stapler validate`.
7. It creates a draft GitHub release for the tag with the DMG attached. The notes carry the version, the ChatGPT choice, the revoked count, the CHANGELOG section for the version and the check output. There is no auto-publish: the owner reviews the draft and publishes it by hand (docs/RELEASE.md).

The job may run for up to 360 minutes, the hosted-runner limit, because the first notarisation of a new bundle id can take hours.

Repository secrets (Settings > Secrets and variables > Actions):

| Secret | Maps to | Needed |
|---|---|---|
| `APPLE_CERTIFICATE` | `APPLE_CERTIFICATE` | always: base64 of the Developer ID Application `.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | `APPLE_CERTIFICATE_PASSWORD` | always |
| `APPLE_SIGNING_IDENTITY` | `APPLE_SIGNING_IDENTITY` | always: `Developer ID Application: Name (TEAMID)` |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | the same names | the Apple ID route |
| `APPLE_API_ISSUER`, `APPLE_API_KEY` | the same names | the API key route |
| `APPLE_API_PRIVATE_KEY` | written to `$RUNNER_TEMP/private_keys/AuthKey_<APPLE_API_KEY>.p8`, exported as `APPLE_API_KEY_PATH` | the API key route: base64 of the `.p8` |

Set one notarisation route. If `APPLE_ID` is set, both Tauri and the DMG step use the Apple ID route.

Repository variable, for tag pushes only: `TALOS_RELEASE_CHATGPT_<version>` set to `on` or `off`.

The workflow file was checked with a YAML parser; `actionlint` was not run (not installed on the machine that wrote it). The first real run is the first test of the signing secrets.
