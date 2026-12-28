# Talos Labs

A local-first security assistant for macOS. Talos checks security settings, explains findings, watches for changes, and offers actions you review and confirm.

[Download for Mac](https://github.com/C00kieMonsta/talos-labs/releases/latest/download/Talos-Labs.dmg) · [Website](https://taloslabs.si/) · [Contribute](CONTRIBUTING.md) · [Documentation](docs/README.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE.md)

## Download for Mac

[Download Talos-Labs.dmg](https://github.com/C00kieMonsta/talos-labs/releases/latest/download/Talos-Labs.dmg). This link always points to the latest release. Talos needs macOS 26 or later. One app runs on Apple silicon and Intel Macs.

Open the DMG and drag Talos Labs to Applications. Preview builds are not notarised by Apple, and macOS blocks their first open. The release notes say whether a build is a preview. To open a preview:

1. Open Talos Labs, then choose Done.
2. Open System Settings, then Privacy & Security.
3. Choose Open Anyway for Talos Labs, then confirm.

Every release lists the SHA-256 checksum of `Talos-Labs.dmg`. To compare it, run `shasum -a 256 ~/Downloads/Talos-Labs.dmg`. All releases are on the [releases page](https://github.com/C00kieMonsta/talos-labs/releases).

## What it does

- Checks macOS security settings and guides you through findings.
- Opens to a Protection dashboard with monitoring status, coverage gaps, detections, and local history.
- Watches for unusual system changes and rechecks after changes in watched startup folders. Protection offers 15-minute, hourly, and four-hour schedules for this Mac.
- Shows local evidence for system signals. You can mark a reviewed change as expected to update the baseline for related checks.
- Checks selected files and monitors Downloads with a separately installed ClamAV engine.
- Reviews software advisories and offers confirmed actions.
- Provides optional explanations through Apple Intelligence, a downloaded local model, your own model server, or a connected ChatGPT or Claude plan.
- Includes storage cleanup and password review tools with explicit confirmation.

Select **Enable monitoring** in Protection to start the local watch. Talos keeps watching when you close the window and sets up a login item. Protection shows whether macOS allows the item to run at sign-in. Install ClamAV and update its rules to enable Downloads monitoring.

Detection runs locally without an AI model. Background watch checks use local rules and can use a selected on-device model. Cloud analysis is available for requested investigations with a connected provider. A Downloads alert opens the associated file evidence when a single detection was saved. Talos can move a detected file into its private folder after you confirm. Its file monitor checks changes after they happen. [The security model](docs/SECURITY-MODEL.md) describes what can leave the device and where confirmation is required.

## Use your own model

Talos can use a model on your own server, on this Mac or on your local network. Any server with the OpenAI-compatible chat API works, such as Ollama, LM Studio, llama.cpp, vLLM and Jan. A local-network box such as [Arx](https://arx.info/) works if it offers that API. This option needs no account and no licence. Pick **Your own model** on the Connect screen. Talos finds a server on this Mac's usual ports, or you type its address. Talos sends requests only to this Mac and private network addresses. [Your own model](docs/LOCAL-MODELS.md) covers addresses, keys, thinking models and what Talos sends.

The app is in active development. Native support targets **macOS 26 and later**. Linux and Windows can run the TypeScript tests and browser demo. The native collectors do not support those platforms yet. Local builds are not notarised. Detection coverage and native limitations are documented in [the product reference](docs/PRODUCT.md) and [QA report](docs/QA-REPORT.md).

## Try the browser demo

Install Node.js 22.22.2 or later and pnpm 10.20.0, then:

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

Some software works with Talos but is not in this repository or the app:

- Model weights. The app downloads a Qwen3.5 2B or 4B GGUF file from Hugging Face only when you ask, at a pinned revision with a checked SHA-256. The Qwen Team made the models and Unsloth quantised them. Both repositories declare Apache-2.0.
- ClamAV. You install it separately, for example with Homebrew. Talos runs it as its own program. ClamAV is licensed under GPL-2.0.
- Your own model server. Ollama, LM Studio, llama.cpp, vLLM, Jan and similar servers keep their own licences. Talos talks to them over their HTTP API.
