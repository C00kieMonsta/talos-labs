# macOS signing and notarisation

Local development and public distribution use different signing configurations. Contributors can build and test without an Apple Developer account. Public macOS packages need the maintainer's Developer ID identity and notarisation credentials.

## Local builds

```sh
pnpm desktop:app
```

The build wrapper uses ad hoc signing when no Apple identity or certificate is supplied. This supports local testing. It does not produce a notarised release.

The release workflow uses the same ad hoc signing when it runs with `signing: adhoc`. That preview release lets people download the app before the Developer ID secrets exist. macOS blocks the first open of an ad hoc app that came from the internet. The person opens it once, chooses Done, then chooses Open Anyway in System Settings, Privacy & Security. Socket-table checks can stay unavailable in a preview, as in local builds.

macOS permission grants depend on app identity and may need renewal after rebuilding. Some system checks remain unavailable in ad hoc builds. See [the socket-table reference](notes/socket-table-signing.md).

## Release identity

Use a Developer ID Application certificate for direct distribution. Keep the certificate's private key and notarisation credentials outside the repository. Apple documents [Developer ID certificates](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) and [notarisation](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution).

The release workflow uses these secrets:

| Secret | Purpose |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64-encoded signing certificate and private key in a `.p12` export |
| `APPLE_CERTIFICATE_PASSWORD` | Password for that export |
| `APPLE_SIGNING_IDENTITY` | Developer ID Application identity |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | Apple ID notarisation route; password is app-specific |
| `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_PRIVATE_KEY` | Alternative App Store Connect API route; private key is base64-encoded `.p8` content |

Use one notarisation route. The workflow writes an API private key only to the runner's temporary directory. Release credentials must never be available to pull-request jobs.

## Bundle configuration

`apps/desktop/src-tauri/tauri.conf.json` defines the macOS minimum version, hardened runtime, entitlements, icons, DMG layout, and bundled resources.

- The minimum system version is macOS 26.
- Both `talos-ai` and `talos-local` are bundled native helpers.
- `Entitlements.plist` contains the Apple-events entitlement used by the login-item collector.
- The source licence and `NOTICE` are included as resources.
- `Info.plist` provides the Apple-events usage description.

Review entitlement changes as security changes. Do not add debugging or library-validation exceptions to solve a release problem without understanding the cause.

## Universal build

Install both Rust targets:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
pnpm desktop:build --target universal-apple-darwin --bundles app,dmg
```

The Tauri build hook prepares the web assets and both helpers. The output directory is `apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/`.

A signed local build requires the configured signing identity and notarisation credentials. The [release workflow](../.github/workflows/release.yml) performs these steps on a clean runner.

## Verification

Use the generated app path in these checks:

```sh
codesign --verify --deep --strict --verbose=2 "path/to/Talos Labs.app"
codesign -dv --verbose=2 "path/to/Talos Labs.app"
codesign -d --entitlements - "path/to/Talos Labs.app"
spctl -a -vv -t install "path/to/Talos Labs.app"
xcrun stapler validate "path/to/Talos Labs.app"
```

Check both helper signatures and architecture slices as well. The release workflow rejects unexpected bundled executables and verifies that the app and helpers contain both Apple silicon and Intel code.

The DMG is notarised and stapled separately. Validate its stapled ticket and test the downloaded package on a separate Mac before publishing. Check permissions, native actions, helper launch, menu-bar behavior, and the installer layout. A successful build alone is not a release validation.

## CI

Contributor CI needs no signing credentials. The release workflow is manually dispatched from a version tag and creates a draft release. [RELEASE.md](RELEASE.md) describes the publication sequence.
