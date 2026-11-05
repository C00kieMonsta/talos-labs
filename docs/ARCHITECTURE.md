# Architecture

Talos Labs is a pnpm workspace with a Tauri desktop app and a shared TypeScript core. Native support targets macOS. The browser demo replaces native adapters with synthetic fixtures.

## Packages

| Location | Responsibility |
| --- | --- |
| `packages/core/src/domain` | Shared types and validation |
| `packages/core/src/rules` | Rule catalogue and deterministic evaluation |
| `packages/core/src/ports` | Interfaces used by the UI and platform adapters |
| `packages/core/src/fixtures` | Synthetic states for tests and the demo |
| `apps/desktop/src` | React views, controllers, and adapters |
| `apps/desktop/src-tauri/src` | Native collection, actions, persistence, and provider transports |
| `apps/desktop/sidecar` | Swift helper for Apple Intelligence |
| `apps/desktop/local-ai` | Build configuration for the local inference helper |
| `apps/desktop/password-companion` | Chrome companion for approved password actions |

## A check-up

1. The UI requests collection through an adapter.
2. Rust reads fixed system sources and returns a structured `SystemState`.
3. The core validates the state and evaluates the rule catalogue.
4. The UI presents findings and authored remediation.
5. Optional AI receives a bounded projection for explanation. It does not determine the security score.

An unavailable source remains unavailable. It does not become a passing check. Progress and cancellation are separate from completed findings.

## Native actions

The UI asks Rust to prepare an action for a known rule or incident. Rust validates the request and returns a bounded plan. The user reviews the plan and confirms execution. Native code rechecks the plan, its lifetime, and current preconditions before acting.

Actions use fixed native implementations. Model output does not become a shell command, path, or executable. The app does not collect the user's administrator password. Settings that need administrator access use System Settings or written instructions.

## Monitoring and evidence

The menu bar watch schedules native probes and compares their output with a stored baseline. File protection, software advisories, research, and local history have separate evidence and status models. An AI research report is not a confirmed local detection.

The UI keeps pending work and results bound to their originating request. Cancellation, provider changes, navigation, and new reports must retire results that no longer apply.

## Persistence and secrets

Native modules own filesystem access and credential storage. The webview has no general filesystem or shell interface. Each feature defines its own persisted records and retention behavior. Password imports stay in the native review session; explicit exports are a separate operation.

Read the [security model](SECURITY-MODEL.md) for exceptions, limits, and external data flows.

## Shared contracts

TypeScript defines the shared system-state shape. Rust mirrors that shape with Serde. Emitted fixtures are deserialised and round-tripped by native tests. Tauri commands are declared in `apps/desktop/src-tauri/commands.txt` and constrained by window capabilities.

Use [Extending the app](EXTENDING.md) for the change sequence. Add new fields to fixtures, validators, and native mirrors together.
