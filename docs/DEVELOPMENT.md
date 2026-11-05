# Development

For the contribution process, read [CONTRIBUTING.md](../CONTRIBUTING.md). Run commands from the repository root unless a command says otherwise.

## Requirements

| Work | Requirements |
| --- | --- |
| Core, React UI, browser demo | Node.js 22.18 or later; pnpm 10.20.0 |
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

## Making changes

Read [Architecture](ARCHITECTURE.md) for package boundaries and [Extending the app](EXTENDING.md) for rules, fixes, collectors, and JSON contracts. Keep new dependencies and permissions consistent with the [security model](SECURITY-MODEL.md).

Brand assets live in `apps/desktop/brand/mineral`. Regenerate icon components with `pnpm exec tsx scripts/gen-icons.ts` from `apps/desktop`. Do not edit generated icon components by hand.

CI is configured for pull requests, pushes to `main`, and manual runs. A disabled GitHub workflow must also be enabled in repository settings. The signed-release workflow remains separate and manual.
