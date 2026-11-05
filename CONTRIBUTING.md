# Contributing to Talos Labs

Contributions are welcome: bug reports, documentation, accessibility fixes, tests, and code. You do not need a paid licence, an AI account, an Apple Developer account, or signing credentials to work on the browser UI or run the TypeScript tests.

Read the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

## Start here

1. Check the [issues](https://github.com/C00kieMonsta/talos-labs/issues) and open pull requests for related work.
2. For a small fix, open a pull request directly. For a new feature, dependency, platform, or security boundary change, open an issue to discuss the approach first.
3. Fork the repository, clone your fork, and create a branch for your change.

Good starting points include improving setup instructions, fixing keyboard navigation, adding a regression fixture for a reported bug, and clarifying an unavailable-check message. Ask in an issue if you need help locating the code. Maintainers review contributions as time permits.

## Set up

Use Node.js 22.22.2 or later and pnpm 10.20.0. The `packageManager` field pins pnpm. The browser UI and TypeScript tests work on macOS, Linux, and Windows.

```sh
pnpm install --frozen-lockfile
pnpm --filter @talos/desktop dev:demo
```

Open <http://localhost:1430/?reset=1>. Demo mode uses synthetic fixtures. It does not scan your computer, modify settings, read passwords, or call AI providers. Use `?reset=1&licensed=1` to exercise the paid UI with demo data. Do not use real account data in fixtures.

For native work, use macOS 26 or later, Rust stable, CMake, and Xcode or Command Line Tools with the macOS 26 SDK. From the repository root:

```sh
pnpm --filter @talos/desktop build
pnpm sidecar:build
pnpm desktop
```

The helper build downloads a pinned llama.cpp revision and builds both native helpers. It does not download model weights. Native scans read your Mac's state. Run fixes only on disposable inputs or settings you intend to change.

The native app retains the official build's paid-feature gates. Unit tests and browser fixtures cover both free and paid states without a key. A fork can change its own build under Apache-2.0. Production signing keys are never needed for contributions. See [development](docs/DEVELOPMENT.md) for local build limits and [licensing](docs/LICENSING.md) for the key format.

## Find the code

| Area | Location |
| --- | --- |
| Rules, types, fixtures, deterministic logic | `packages/core/src/`, `packages/core/test/` |
| React UI and adapters | `apps/desktop/src/` |
| Rust collectors, storage, fix engine, AI transports | `apps/desktop/src-tauri/src/` |
| Apple Intelligence helper | `apps/desktop/sidecar/` |
| Local inference helper build | `apps/desktop/local-ai/` |
| Browser QA scripts | `apps/desktop/qa/` |
| Password browser companion | `apps/desktop/password-companion/` |

Read [DEVELOPMENT.md](docs/DEVELOPMENT.md) before adding a rule, fix, or collector. Read [SECURITY-MODEL.md](docs/SECURITY-MODEL.md) before changing permissions, native commands, provider context, or dependencies. Design documents include historical plans. Check the implementation and current development guide before treating a plan as current behavior.

## Validate your change

Run the shared checks from the repository root:

```sh
pnpm check
```

This checks documentation links, types, TypeScript tests, the web build, and version consistency. For a targeted test while iterating:

```sh
pnpm --filter @talos/core test -- path/to/test.ts
pnpm --filter @talos/desktop test -- src/path/to/test.tsx
```

For Rust changes, build the web assets and helpers first, then run:

```sh
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
```

If the desktop app is running, use a separate Cargo output directory to avoid replacing its executable:

```sh
CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

Default tests use fixtures. Tests marked `ignored` and QA commands with `--run` can access live accounts, the network, or the host system. Read each command before opting in. For UI changes, exercise keyboard navigation, light and dark themes, and relevant narrow layouts. [The QA guide](apps/desktop/qa/README.md) lists the browser scripts and their prerequisites.

## Open a pull request

- Keep the change focused. Explain the problem, resulting behavior, and checks you ran. State any checks you could not run.
- Add a regression test for a behavior change when it can catch a real failure. Documentation-only edits do not need new tests.
- Preserve the existing TypeScript and Rust style. Avoid unrelated formatting changes.
- Update documentation when setup, behavior, permissions, or the data contract changes.
- Include lockfile changes when changing dependencies. Preserve upstream copyright and licence notices. Run `pnpm notices` when production dependencies change and review its output.
- Use synthetic data in examples, tests, screenshots, and logs. Never include real passwords, tokens, private keys, mailbox content, licence keys, or personal scan reports.
- Explain security-sensitive changes, including what crosses the native/webview or local/remote boundary and where user confirmation happens.

CI runs on pull requests, including forks, without release secrets. A maintainer may need to approve a first-time contributor's workflow run. Signed releases remain a separate maintainer workflow.

Contributions are accepted under [Apache-2.0](LICENSE.md), the same licence as the project. Submit only work you have the right to license. No separate contributor agreement or copyright assignment is required.
