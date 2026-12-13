# User interface

The desktop app uses React and the Mineral visual system. Components and styles live in `apps/desktop/src`. The browser demo is the first place to develop and review UI changes.

## Navigation

The main destinations are Guide, Security, Storage, Passwords, and Settings.

| Destination | Purpose |
| --- | --- |
| Guide | Conversation, check-up guidance, and the security side panel |
| Security | Detailed findings and evidence |
| Storage | Reviewed cleanup and protected-data decisions |
| Passwords | Import, compare, review, and explicitly export credentials |
| Settings | Preferences, permissions, licence information, and advanced setup |

The Guide's side panel has Review, Watch, History, and AI tabs. Opening a tab should not start a scan, sign-in, or provider request. Keep the conversation and its draft stable while the user navigates.

## Interaction rules

- Use explicit actions for checks, native changes, exports, and provider connections.
- Show pending, cancelled, unavailable, incomplete, and stale states distinctly.
- Keep a useful recovery action available after failure.
- Move focus to the new context after navigation or a completed dialog.
- Preserve visible labels, keyboard operation, and accessible names.
- Keep technical evidence available under details without overwhelming the default view.

File checks show the saved outcome, target, finish time and coverage gaps before opening details. A monitored subfolder is named relative to Downloads. Changed-file batches say that they were not full-folder checks. Legacy reports without a recorded target keep that uncertainty visible. Check details records the checker version and detection-rule date used for that scan. The next folder selection and current checker readiness are separate from that saved evidence. See the [Malwarebytes comparison](notes/malwarebytes-and-rune.md) for the inspection evidence and rationale.

## Visual system

Use the existing tokens in `apps/desktop/src/styles/tokens.css`. The default interface uses light surfaces and a dark title strip. The internal dark-theme override remains covered by QA.

Use generated icons from the [Mineral assets](../apps/desktop/brand/mineral/README.md). Do not introduce a second icon system or hardcode colors where a token exists. Respect reduced-motion settings.

## Review

Run the relevant component tests and [browser QA](../apps/desktop/qa/README.md). Review short and wide windows, keyboard focus, contrast, overflow, and loading or failure states. Use synthetic data in screenshots.

[Detailed design references](design/README.md) document feature contracts. Earlier interface reviews remain in Git history.
