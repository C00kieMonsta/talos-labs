# Extending the app

Read [Architecture](ARCHITECTURE.md) and [the security model](SECURITY-MODEL.md) before adding a rule, collector, action, or provider capability. Paths below are relative to the repository root.

## Add a rule

1. Define the rule in `packages/core/src/rules/macos/` using the existing rule structure.
2. Keep evaluation pure. A rule reads typed state; it does not perform I/O or invoke a model.
3. Distinguish pass, fail, and unavailable evidence. Do not infer a pass from a missing source.
4. Add synthetic tests for supported, failing, unavailable, and boundary cases.
5. Update the catalogue and [rule reference](RULES.md). Use [CIS-MAP.md](CIS-MAP.md) only when the benchmark mapping applies.
6. Add the relevant guided text, labels, and fixture coverage. Reuse the existing design tokens and interaction patterns.

Discuss a new permission or data source in an issue before implementing it.

## Add a collector

1. Add or extend the TypeScript domain type and state validator.
2. Update `SECTION_KEYS` and every affected fixture. Unsupported platforms must remain explicit.
3. Mirror the data in Rust with matching Serde names and nullability.
4. Separate parsing from I/O. Add parser fixtures and tests for malformed, partial, and permission-denied output.
5. Register the collector and progress state. Use an existing fixed native source or add a reviewed allow-listed command.
6. Bound file sizes, subprocess time, output, and item counts. Keep raw output and credentials out of reports.
7. Emit shared fixtures and run the native contract tests.

Captured fixtures must be sanitised before inclusion. Never copy a real user's secrets or identifying data into a fixture.

## Add an action

An action needs a native implementation, a preview contract, explicit confirmation, and a verified outcome. Reuse the catalogue and plan flow. Do not add a general shell, executable, path, or process-control interface.

Validate inputs during preview and again during execution. Bind the plan to the relevant record, expire it, and reject changed preconditions. Preserve cancellation, partial outcomes, and recheck failures.

Add tests for rejected arguments, expiry, permission failures, cancellation, and outcomes that cannot be verified. Update the UI's confirmation text and [security reference](design/SECURITY-DETAILS.md) when the boundary changes.

## Change a shared contract

`packages/core/src/domain/system-state.ts` defines the system-state shape. Rust mirrors it. JSON keys use camelCase, and field nullability must match.

```sh
pnpm --filter @talos/core fixtures:emit
pnpm check
CARGO_TARGET_DIR=apps/desktop/src-tauri/target-check cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
```

The native round-trip tests deserialize emitted TypeScript fixtures and compare the serialized result. Add malformed-input tests at the boundary as well as valid round trips.

## Add or change a native command

Register the command in `apps/desktop/src-tauri/commands.txt` and grant only the capability needed by the intended window. Update the adapter, input validation, cancellation behavior, and tests together.

Keep provider task inputs narrow. A new feature must not gain access to another feature's secrets or evidence by reusing a broad request type.
