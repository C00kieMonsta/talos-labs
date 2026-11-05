# Talos Labs

A local-first security assistant for macOS. Talos checks security settings, explains findings, watches for changes, and offers actions you review and confirm.

[Contribute](CONTRIBUTING.md) · [Documentation](docs/README.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE.md)

## What it does

- Checks macOS security settings and guides you through findings.
- Watches for changes and keeps a local security history.
- Checks selected files with a separately installed ClamAV engine.
- Reviews software advisories and offers confirmed actions.
- Provides optional explanations through Apple Intelligence, a downloaded local model, or a connected ChatGPT or Claude plan.
- Includes storage cleanup and password review tools with explicit confirmation.

Detection runs locally without an AI model. Remote AI is optional. [The security model](docs/SECURITY-MODEL.md) describes what can leave the device and where confirmation is required.

The app is in active development. Native support targets **macOS 26 and later**. Linux and Windows can run the TypeScript tests and browser demo. The native collectors do not support those platforms yet. Local builds are not notarised. Detection coverage and native limitations are documented in [the product reference](docs/PRODUCT.md) and [QA report](docs/archive/QA-HISTORY.md).

## Try the browser demo

Install Node.js 22.18 or later and pnpm 10.20.0, then:

```sh
git clone https://github.com/C00kieMonsta/talos-labs.git
cd talos-labs
pnpm install --frozen-lockfile
pnpm --filter @talos/desktop dev:demo
```

Open <http://localhost:1430/?reset=1>. The demo uses synthetic data. It does not scan your computer, change settings, or call AI providers. Add `&licensed=1` to explore the paid UI with fixtures. No account or licence key is needed.

## Run the Mac app

Use macOS 26 or later, Rust stable, CMake, and Xcode or Command Line Tools with the macOS 26 SDK. After installing the JavaScript dependencies above:

```sh
pnpm --filter @talos/desktop build
pnpm sidecar:build
pnpm desktop
```

The helper build downloads pinned llama.cpp source and compiles both native helpers. Model weights are downloaded only when requested in the app. Apple Intelligence and live AI-provider connections are optional.

Native scans read your Mac's state. Review proposed actions before applying them. See [development setup and permissions](docs/DEVELOPMENT.md) for details.

## Contribute

Bug reports, documentation, accessibility improvements, tests, and code are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, first contribution ideas, the review process, and native checks. Follow the [code of conduct](CODE_OF_CONDUCT.md).

Run the shared checks from the repository root:

```sh
pnpm check
```

This checks documentation links, types, TypeScript tests, the web build, and versions. It needs no paid accounts or signing keys. Pull requests run these checks plus native Rust tests and Clippy on macOS.

Use [issues](https://github.com/C00kieMonsta/talos-labs/issues) for bugs and feature proposals. Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

## Repository map

| Path | Purpose |
| --- | --- |
| `packages/core` | TypeScript rules, domain logic, fixtures, and contracts |
| `apps/desktop/src` | React UI and adapters |
| `apps/desktop/src-tauri` | Rust collectors, native actions, storage, and AI transports |
| `apps/desktop/sidecar` | Apple Intelligence helper |
| `apps/desktop/local-ai` | Embedded local inference build and notices |
| `apps/desktop/password-companion` | Browser companion for confirmed password actions |
| `apps/desktop/qa` | Browser QA with synthetic data |
| `docs` | Development, product reference, security model, and design history |

## Licence

Talos Labs source code is licensed under [Apache-2.0](LICENSE.md). You may use, modify, and redistribute it under that licence. Contributions use the same licence.

The official app retains its commercial feature-key system. You do not need to purchase a key to contribute, run tests, or modify your own build. Commercial offerings do not change the source licence. The Talos Labs name and marks identify the project; Apache-2.0 does not grant trademark rights.

Third-party components retain their own licences. See [NOTICE](NOTICE), [bundled dependency notices](apps/desktop/public/third-party-notices.txt), and [local-runtime notices](apps/desktop/local-ai/licenses/upstream-notices.txt).
