# Development

For the contribution process, read [CONTRIBUTING.md](../CONTRIBUTING.md). Run commands from the repository root unless a command says otherwise.

## Requirements

| Work | Requirements |
| --- | --- |
| Core, React UI, browser demo | Node.js 22.22.2 or later; pnpm 10.20.0 |
| Native desktop app | macOS 26 or later; Rust stable; CMake; Git; Xcode or Command Line Tools with the macOS 26 SDK |
| Browser QA | Google Chrome for the default harness; see [browser QA](../apps/desktop/qa/README.md) for WebKit |

The root `packageManager` field pins pnpm. Install dependencies with the checked-in lockfile:

```sh
pnpm install --frozen-lockfile
```

## Browser development

```sh
pnpm --filter @talos/desktop dev:demo
```

Open <http://localhost:1430/?reset=1>. Add `&licensed=1` to exercise the paid UI. The demo uses synthetic adapters and does not call native APIs or live providers.

Demo mode is a Vite build-time flag. Page parameters can select fixtures, but cannot enable demo mode in a native build. Tauri rejects builds with `VITE_TALOS_DEMO=1`.

For stable browser screenshots, serve a fixed build instead of a development server:

```sh
cd apps/desktop
VITE_TALOS_DEMO=1 pnpm exec vite build --outDir /tmp/talos-demo-dist
pnpm exec vite preview --outDir /tmp/talos-demo-dist --port 1431
```

## Native development

Build the frontend and both native helpers before starting Tauri:

```sh
pnpm --filter @talos/desktop build
pnpm sidecar:build
pnpm desktop
```

The Swift helper links FoundationModels. The local inference helper builds from a pinned llama.cpp revision. Its first build needs network access. Source and build caches stay under `apps/desktop/src-tauri/target-check/local-runtime`.

The helper command builds Apple Intelligence binaries for both Mac architectures and the local inference binary for the host architecture. Tauri's universal release build prepares both architectures. Model weights are not bundled or required for development.

Local app bundles use ad hoc signing when no signing identity is configured:

```sh
pnpm desktop:app
```

They are for local testing. See [Signing](SIGNING.md) for permission limits and signed distribution.

## Commands

| Command | Purpose |
| --- | --- |
| `pnpm check` | Type checks, TypeScript tests, web build, and version checks |
| `pnpm typecheck` | Check core, desktop, and QA TypeScript |
| `pnpm test` | Run TypeScript tests |
| `pnpm build` | Build the workspace frontend |
| `pnpm notices` | Regenerate bundled dependency notices |
| `pnpm --filter @talos/core fixtures:emit` | Emit shared JSON fixtures for native contract tests |
| `pnpm scan` | Collect this Mac's state and print the evaluated report |
| `pnpm scan --json` | Print a machine-readable report |
| `pnpm scan path/to/state.json` | Evaluate a saved synthetic system state |
| `pnpm desktop:build` | Build the native app and bundles |

`pnpm scan` without an input file reads the host computer. Review the command's purpose before sharing any output.

## Native checks

```sh
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
```

Native tests need the frontend build and helper files. If the desktop app is running, keep check output separate from its executable:

```sh
CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Tests marked `ignored` and commands with `--run` may access live services or change disposable system state. Read [TESTING.md](TESTING.md) and the relevant example before opting in.

## Permissions

The app reports unavailable sources when permissions are missing. Full Disk Access and Automation are separate macOS permissions. Grant only those needed for the feature being tested. GUI automation tools may also need their own Accessibility permission; that is separate from Talos permissions.

Permission grants can change after a local rebuild because code identity changes. Socket-table checks can remain unavailable in ad hoc builds. Do not alter a passing rule or fake a result to hide that limitation. [The socket-table note](notes/socket-table-signing.md) records the observed boundary.

## Optional integrations

- **Apple Intelligence:** requires a supported Mac and available system models. Building the helper does not make those models available.
- **Downloaded local AI:** enabled through Settings. Downloading and selecting a model are separate actions. Weights stay outside the app bundle.
- **ClamAV:** install separately for live file checks. Talos does not start a ClamAV service. Use disposable test files and an updated rules database.
- **Gmail and remote AI:** normal tests use synthetic adapters. Live checks need explicit opt-in and the relevant account connection.
- **Password companion:** follow [its setup guide](../apps/desktop/password-companion/README.md). Use synthetic credentials during development.

### Gmail account integration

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

Google's read-only grant covers the mailbox. The ten-message limit and inbox-only queries are Talos's application limits, not narrower Google account permissions. A real-account smoke check should verify sign-in, one selected-message review, disconnect and reconnect. Run these steps only with an account you control. Fixture tests do not verify a live connection.

No Google client secret is embedded or requested. Refresh tokens are stored in the macOS Keychain. The frontend receives an opaque connection revision and no token. Disconnect removes Talos's saved token and retires pending account work. Google account permissions can also be revoked in the account's third-party access settings.

Google classifies `gmail.readonly` as a restricted scope. Public distribution and any transfer of restricted data to a server have separate verification and assessment requirements. Explicit consent in Talos does not complete Google's review. See the [Gmail scope requirements](https://developers.google.com/workspace/gmail/api/auth/scopes). Testing-mode external apps can receive refresh tokens that expire after seven days. The app must handle reconnects, as described in [Google's refresh-token rules](https://developers.google.com/identity/protocols/oauth2#expiration).

Without a valid client ID, the app shows that Gmail is unavailable in this build. No placeholder client ID is substituted. Offline unit and browser QA use synthetic messages and make no Google account calls. Real sign-in, refresh, revocation and message retrieval remain an integration gate until the registered client is supplied. Google's [Gmail desktop quickstart](https://developers.google.com/workspace/gmail/api/quickstart/python) covers the project setup, independent of the Python sample code.


## Making changes

Read [Architecture](ARCHITECTURE.md) for package boundaries and [Extending the app](EXTENDING.md) for rules, fixes, collectors, and JSON contracts. Keep new dependencies and permissions consistent with the [security model](SECURITY-MODEL.md).

Brand assets live in `apps/desktop/brand/mineral`. Regenerate icon components with `pnpm exec tsx scripts/gen-icons.ts` from `apps/desktop`. Do not edit generated icon components by hand.

CI is configured for pull requests, pushes to `main`, and manual runs. A disabled GitHub workflow must also be enabled in repository settings. The signed-release workflow remains separate and manual.
