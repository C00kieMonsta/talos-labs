# Testing

Use the smallest relevant check while developing. Run the shared checks before opening a pull request. All commands below start from the repository root unless stated otherwise.

## Shared checks

```sh
pnpm install --frozen-lockfile
pnpm check
```

This runs TypeScript checks, core and desktop unit tests, the web build, and version consistency checks. It needs no account, licence key, signing certificate, or model download.

For focused work:

```sh
pnpm --filter @talos/core test -- path/to/test.ts
pnpm --filter @talos/desktop test -- src/path/to/test.tsx
pnpm --filter @talos/core fixtures:emit
```

## Native tests

Prepare native dependencies as described in [Development](DEVELOPMENT.md), then:

```sh
CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check cargo clippy --locked --manifest-path apps/desktop/src-tauri/Cargo.toml --all-targets -- -D warnings
```

The alternate target directory avoids replacing the executable used by a running development app. Default native tests cover parsing, contracts, validation, cancellation, storage, and action planning with fixtures or temporary files.

Tests marked `ignored` are opt-in. They can access the network, existing provider credentials, macOS permissions, or real system behavior. Do not run all ignored tests as a routine contribution check. Inspect and select the relevant test explicitly.

## Browser QA

The [browser QA reference](../apps/desktop/qa/README.md) lists the feature scripts and prerequisites. Browser QA normally uses synthetic adapters. For example:

```sh
cd apps/desktop
pnpm exec tsx qa/workspace.ts --port 1580 --out /tmp/talos-workspace
```

Check keyboard focus, cancellation, loading and unavailable states, light and dark presentation, narrow layouts, and serious accessibility findings. Keep real user data out of screenshots and recordings.

A browser pass verifies UI and adapter behavior. It does not prove native permission handling, provider availability, malware detection quality, or delivery of a real operating-system action.

## Native and live verification

Use disposable inputs and explicit consent for tests of file actions, password changes, software updates, provider calls, and permission prompts. Record:

- The commit, toolchain, OS version, and app signing status.
- The command and whether it used fixtures or a live service.
- The outcome and any unavailable or untested paths.
- Sanitised evidence needed to reproduce the result.

Never replace a missing live check with a fixture result. A model response is not evidence that a system action completed. An EICAR file verifies scanner plumbing, not detection efficacy.

## Workflow checks

CI also runs provider kill-switch builds and Gitleaks. Workflow edits should pass `actionlint`. The [launch guide](OPEN-SOURCE.md) describes the secret-scanning configuration and repository settings.

The latest results are recorded in [QA-REPORT.md](QA-REPORT.md). Older reports are in the [archive](archive/README.md).
