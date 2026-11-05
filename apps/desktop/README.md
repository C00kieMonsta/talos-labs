# Desktop app

Tauri 2 desktop app with a React interface, Rust native services, and optional local or remote AI explanations.

Start with the [project README](../../readme.md), [development guide](../../docs/DEVELOPMENT.md), and [contribution guide](../../CONTRIBUTING.md).

- `src/`: React views, controllers, and platform adapters.
- `src-tauri/`: native collection, actions, storage, and provider transports.
- `sidecar/`: Swift helper for Apple Intelligence.
- `local-ai/`: build configuration for the local inference helper.
- `password-companion/`: Chrome extension for approved password actions.
- `qa/`: browser checks with synthetic data.

Use [the QA reference](qa/README.md) for browser scripts and [the security model](../../docs/SECURITY-MODEL.md) before changing native permissions or data flows.
