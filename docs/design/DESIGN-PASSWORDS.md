# Password assistant

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

## Current workflow

Passwords compares user-selected Apple Passwords and Chrome CSV exports. It can review an inventory with the connected ChatGPT or Claude provider, check exposed password values through Pwned Passwords, apply a reviewed source preference to conflicts, and guide account changes through a local Chrome companion.

The five-minute target is inventory review, prioritization and starting supported changes. It is not a guarantee that 500 unrelated websites will accept password changes in that time. MFA, CAPTCHA, recovery, site policies and manager saves remain real constraints. No live account was changed during development checks.

## Import, matching and lifetime

A native picker selects each CSV. Bounded parsing rejects malformed headers and row widths atomically. Skipped rows remain explicit. A source is replaced only after successful parsing. Matching preserves URL paths, query parameters, trailing slashes and exact usernames. Fragments are removed. Reports show only the origin, labels and opaque ids.

Imported passwords, notes and generated replacements stay in native session memory with best-effort zeroization of owned buffers. They do not enter the Talos webview, AI, logs, settings, activity history or ordinary reports. Operating-system and runtime copies cannot be guaranteed erased. Clear, source replacement and quitting drop session data and revoke browser grants. Clipboard output is explicit and clears after 30 seconds if no other application changed the clipboard.

No live Keychain, Passwords.app vault or Chrome password database is read. CSV and browser assistance have separate boundaries. The posture score and macOS password-policy rule remain separate from this account inventory.

## Fast review and AI

Review all can first screen exposure, then request a provider plan. Both choices require separate visible consent. The dedicated `password_review` task is supported by the existing ChatGPT, Claude plan, Claude API and developer Ollama adapters. It does not need a Mac check-up report. Apple/on-device providers use authored local planning instead.

The model receives site hostnames, opaque service ids and bounded counts for accounts, weakness, reuse, exposure, conflicts and coverage. The projection excludes usernames, titles, notes, full URLs, passwords, hashes, browser text and history. A compact table keeps a typical 500-service inventory within Claude's prompt limit. AI coverage is labelled as accounts included out of the inventory total. At most 500 services enter one model call.

The output is a bounded summary, up to 24 service/action priorities and up to five short next steps. Validation binds site ids to the supplied inventory and actions to an authored enum. Links, commands, unknown ids and unsupported action claims are rejected. Distinct actions for the same service are allowed. Recommendations are advisory. Models cannot choose selectors, run scripts, reveal passwords or mark changes complete. Model results stay outside general chat and saved reports.

Local planning remains available without AI. A source preference can select one unambiguous Apple or Chrome version across conflicts after confirmation. Multiple different versions within that chosen source remain unresolved. Source choice is not authentication evidence.

## Exposure screening

Pwned Passwords screening hashes each imported value locally with SHA-1 for its range protocol. Only five hexadecimal hash characters are sent to the fixed HTTPS endpoint. Full hashes, passwords, usernames and account domains are not sent. Padding is requested, redirects are refused, responses and time are bounded, and six workers query each unique prefix once. Cancellation or source replacement discards stale results.

Results distinguish exposed, not found in the corpus, unavailable and not checked. Each saved version shows its result. Account filters select exposed values or incomplete checks, and partial coverage remains explicit. No match is not proof of safety. A match does not prove that this account or website was breached. Unavailable ranges remain unknown. The check has a two-minute scheduling budget plus the final bounded in-flight request. Import and local comparison remain offline.

## Change queue and browser tools

The queue prioritizes provider recommendations and observed exposure/reuse, with user-confirmed or deferred accounts at the end. It records ready, prepared, opened, self-confirmed and deferred states in memory. Opening a site, generating a replacement or delivering a fill never marks a change complete. Native code generates a 24-character replacement with upper/lowercase letters, digits and symbols. Site-specific policies may require the manager's own generator.

Start assisted change prepares the replacement, approves filling and opens the change page in one action. The Chrome companion is a local unpacked Manifest V3 extension. Its production manifest requests activeTab, scripting, session storage and loopback access only. It has no background access to websites or Chrome's vault. Open companion folder exposes the bundled folder for Load unpacked in Chrome. Pairing is explicit using a code copied from Talos. The token stays out of the Talos webview, model input and logs.

A loopback-only native server requires the session bearer token and the fixed extension identity. It refuses website origins, validates Host, bounds requests and disables caching. An approved account grant lasts five minutes and permits three fill deliveries. Disconnect, Clear, source replacement or session expiry revokes grants. Expired credential grants are dropped from memory.

Each grant names exact HTTPS origins. For Google, Apple and Microsoft consumer accounts, a small reviewed exact-host table includes their documented account pages. Lookalikes, arbitrary subdomains and custom ports inherit no extra origins. The queue shows these origins before preparation. Other services use the saved origin and `/.well-known/change-password` discovery. A redirect outside the approved set requires manual handling.

The companion fills the top frame only. It checks the active origin, visible inputs, form destination, overrides, challenges and password lengths. Explicit current/new-password autocomplete labels are preferred. A fallback accepts one clearly labelled form with three password fields. Ambiguous forms, cross-origin submissions and MFA/CAPTCHA stay manual.

Filling alone is the default. A separate checkbox and button approve filling and submitting one clearly labelled password-change form. Only a single Change/Update/Save Password button can be used. This consumes the grant, so the companion cannot blindly retry a submission. Submission is not verification of acceptance or saving. The person must check the site's result and save the credential in the authoritative manager.

Completion requires the person's explicit confirmation. If a Talos replacement was prepared, the person must state whether it was used. The export substitutes it only when that choice is confirmed. If another password was used, export is blocked until a fresh credential export is imported. This avoids restoring an old or unused value.

## Export and source of truth

A reviewed CSV targets Apple Passwords or Chrome. Export refuses unresolved conflicts and unsupported fields, including verification-code fields in unselected variants. Distinct notes from same-password records are preserved with source labels. The selected plaintext file is the intentional disk-storage exception. It uses an atomic private file write and requires explicit acknowledgement.

Saving a CSV does not update a vault. Apple imports do not replace existing logins, so conflicts may need manual updating there. The interface explains import and file removal. No continuous two-way sync, Credential Exchange integration, background password rotation or independently verified account-change status is claimed.

## Validation

`qa/password-companion.ts` loads the actual extension in isolated Chromium and uses the real native loopback bridge with synthetic credentials. Its temporary QA manifest adds only the fixture website permission so an inactive popup page can exercise actions without a physical toolbar click. The production manifest remains activeTab-only for websites. No personal browser profile is used.

`qa/password-ai-live.ts --run` makes a synthetic 500-account request through the existing native ChatGPT connection. Add `--claude` for the Claude route. It records counts, validation and elapsed time, not credentials. The live ChatGPT check reviewed 500 services, produced 24 valid priorities and completed in 58.65 seconds. Later checks may differ with provider load. The live Claude rehearsal returned `needs_sign_in` on this machine. Its connected route needs a fresh sign-in before live verification; the adapter and browser fixtures pass.

The native range check has an opt-in ignored test using the public example password. Core and UI tests cover private-data projection, bounded output, provider routes, consent and bulk choices. `qa/passwords.ts` covers sizes, themes, accessibility, merge controls and navigation. The dedicated assistant walk exercises exposure, AI planning, generation and explicit completion.

## Sources

- [OpenAI computer-use guidance](https://developers.openai.com/api/docs/guides/tools-computer-use) informs isolated browser testing and credential exclusion. Talos uses its existing model adapters for planning and a local constrained companion for browser actions.
- [Pwned Passwords range API](https://haveibeenpwned.com/API/v3#PwnedPasswords) specifies five-character prefixes and padded responses.
- [Chrome native messaging and extension boundaries](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) distinguishes browser capabilities from vault access. The current companion uses an authenticated loopback bridge.
- [Google password changes](https://support.google.com/accounts/answer/41078), [Apple password changes](https://support.apple.com/en-gb/101567), [Microsoft password changes](https://support.microsoft.com/en-us/accounts-billing/manage/change-your-microsoft-account-password), and [GitHub credentials](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/updating-your-github-access-credentials) support the reviewed account routes.
