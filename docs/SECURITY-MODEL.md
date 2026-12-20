# Security model

Talos separates evidence collection, rule evaluation, explanation, and actions. A model may explain supported evidence and propose an allowed next step. It does not supply executable system commands or decide that a native action succeeded.

Report vulnerabilities through [SECURITY.md](../SECURITY.md). Detailed subsystem contracts and dated review notes are in [the security reference](design/SECURITY-DETAILS.md).

## Boundaries

| Boundary | Input | Control |
| --- | --- | --- |
| System collection | Fixed system sources and allow-listed commands | Native execution, bounded reads, typed results, no administrator command |
| Rule evaluation | Validated `SystemState` | Deterministic TypeScript rules and scores |
| AI explanation | A task-specific projection of allowed evidence | Schema validation, bounded output, provider-specific restrictions |
| Native action | A known rule or incident and a reviewed plan | Explicit confirmation, native validation, expiry, and precondition checks |
| Persistence | Feature-owned records | Native storage, bounded retention, and explicit clearing or export |

An unreadable source is unavailable, not safe. A cached or historical result is not a fresh check. Cancellation must prevent stale work from changing current state.

## Collectors and actions

Collectors use fixed sources and command arguments. Raw command output stays out of structured reports. New collectors must map permission failures and unsupported states explicitly.

The fix engine runs known implementations after a user confirms a plan. It does not accept arbitrary shell text from the webview or an AI provider. The app does not request or store an administrator password. Settings that need administrator access open System Settings or provide instructions.

Previewing, applying, cancelling, and rechecking are separate operations. A successful command exit alone does not establish the intended system state. Partial results and failures remain visible.

## Webview and native code

Rust owns system access. Tauri's command manifest and per-window capabilities restrict which commands a view can invoke. The webview has no general filesystem or shell interface. The content security policy constrains network and resource access.

Validate every native command argument. Prefer a native plan or incident identifier over a webview-supplied path, process ID, executable, or URL. Validate again when consuming an expiring plan.

## AI providers

Remote AI is optional. Explanations, chat, password inventory review, email review, and web research have separate task contracts. Do not widen one contract to satisfy another.

- General explanations receive bounded findings and permitted context.
- Password inventory review receives site names and bounded counts, not passwords, usernames, or hashes.
- Remote email review requires a visible choice before sending the selected excerpt.
- Internet threat research shares selected product names. Paths, installed versions, and raw inventory metadata are outside that projection.
- Local recall and scanner file contents stay outside general model context.

Local Admin is a local AI provider on the Connect screen when `/Applications/Local Admin.app` is installed. Connect opens the app and checks `http://127.0.0.1:11435/v1/models`. Choose a local model and enable the Endpoint page in Local Admin first. Talos uses the one exposed local model for chat, explanations, email review, security briefings, and Watch. It needs no Talos licence or Developer mode. It does not change Local Admin's cloud routing, models, or settings.

The native bridge accepts no endpoint URL or model from the webview. It refuses cloud model IDs, ambiguous model lists, HTTP redirects, and HTTP proxies. Requests use native task schemas and bounded replies. Local prompts describe observed check states instead of positive catalogue titles. They distinguish accepted failures from passing and unknown checks. Disconnecting or quitting Local Admin makes this provider unavailable. Talos does not switch to a cloud model. Optional threat research keeps its separate provider and sharing choice.

Your own model is a local AI provider for any OpenAI-compatible server on this Mac or the local network. Unlike Local Admin, it takes an address, an optional key and a model from the person. Rust normalises the address and accepts only loopback, private, link-local and `100.64.0.0/10` addresses. It resolves the name again before every request and refuses a public result. It refuses redirects, proxies, credentials or a query in the address, and model IDs that name cloud services. The model must be one that the server lists. A one-token chat request checks the key before Talos stores anything. The key stays in the Keychain and never returns to the webview. A connect without a key deletes the stored key, so a key is never sent to a server it was not given for. Requests use the same local prompts, task schemas and reply bounds as Local Admin. Talos cannot see whether the server passes a request on to an online service, and the Connect screen says so. Plain `http` carries prompts and the key unencrypted on the local network. [Your own model](LOCAL-MODELS.md) has the details.

Validate provider output against the task's allowed identifiers and schema. Treat source content and model prose as untrusted. Reject unsupported commands, paths, and claims. A cited research result is not a confirmed local vulnerability.

Provider changes and cancellation retire work from the previous session. An already-sent request may still finish at the provider, but its result must not update a retired application state.

## Files and software

File scanning uses a separately installed ClamAV engine. Selected-file checks, Downloads monitoring, move, restore, and same-account process response are distinct operations. They do not provide verified host isolation or execution blocking.

Software inventory, deterministic advisory matching, optional research, and installation have separate trust boundaries. A version match is not proof of a malicious file. Source failures and incomplete inventory remain visible.

Software installation uses a reviewed native plan. Optional automatic updates require separate, scoped, expiring consent. Revocation prevents future launches; it cannot undo an operation already running.

## Passwords

Password review imports user-selected CSV files into a native session. It does not read live password vaults. Raw passwords stay outside the webview, general logs, and AI context. Owned credential buffers use best-effort zeroization.

The paired Chrome companion is an explicit exception to local credential transport: it receives the approved account's credentials for the reviewed HTTPS origins. Grants are bounded and expire. Filling and submitting require separate approval. MFA, ambiguous forms, and cross-origin destinations remain manual.

Plaintext CSV export is a separate, acknowledged disk write. The user must protect the exported file. A self-confirmed account change is not independent verification that a password manager saved the replacement.

## Data and diagnostics

Keep diagnostics bounded and redact credentials. Use synthetic data in tests, issues, and screenshots. Do not attach personal scan reports, password exports, or mailbox content to public issues.

Each feature defines the records it stores and clears. An explicit export may include information that is excluded from AI context. Review the export's contents before sharing it.

## Development and validation

Demo mode uses synthetic adapters. It cannot be enabled by a URL parameter in a native build. Tests using those adapters establish UI behavior, not native permissions or live-provider results.

Local ad hoc builds can lose macOS permissions after rebuilding. Some system sources remain unavailable without a suitable signed build. Preserve those limitations in results and documentation.

Use the checks in [TESTING.md](TESTING.md) and the extension steps in [EXTENDING.md](EXTENDING.md) when changing a boundary.
