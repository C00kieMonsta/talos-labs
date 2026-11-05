# Talos Labs AI design: your own AI, connected once

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

v0.3 made the app drive. This document adds the AI the maintainer wants under it: the person connects the AI they already pay for, ChatGPT or Claude, once, in the browser, and Talos Labs uses it for explanations, the suggested order and Ask. No API key, no second subscription, nothing typed in Terminal. Apple Intelligence stays as the no-account option on Macs that have it.

This document extends `docs/archive/DESIGN-V03.md` and `docs/design/DESIGN-MINERAL.md`. The security model in `docs/design/SECURITY-DETAILS.md` does not change: the model still receives only the derived document (ids, statuses, counts, the profile), still never runs anything, and its output is still validated before it is shown. Rust still binds every argument and the webview still never writes a command. What changes is who the model is and the sentence "Nothing leaves your Mac", which becomes conditional (section 7).

the maintainer's brief, which this design serves and does not re-open: "Talos lets you connect to one AI provider you already use, to avoid having to use an API key or buy another AI subscription, such that Talos is super seamless. You pay a one-year licence key that costs 24 euro per year and you fully get to use it with your AI subscriptions." Both developers and non-developers use this. Facts about providers below were checked on 2026-10-16.

Price since 2026-10-20: EUR 39 a year (`docs/design/DESIGN-TIERS.md`).

Protocol correction, 2026-10-22: all ChatGPT inference uses `store: false` and `stream: true`, without `max_output_tokens`. The watch buffers the bounded stream and accepts a verdict only after `response.completed`; incomplete and failed streams yield no verdict. OAuth refresh includes `resource=https://api.openai.com/v1`. This supersedes older request examples below. Sources: [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

Decisions taken where the brief left room:

- **No AI step in Welcome.** v0.3's three taps to a report stay. The connect screen is offered the first time the person opens "Explain this", as a row on the end screen, and in Settings. It is never on the path: no step waits on it.
- **One provider at a time.** "Your AI" is one of ChatGPT, Claude or On this Mac. Switching replaces, it does not add. Developer mode keeps the Claude API key and Ollama as extra providers, unchanged.
- **Remote AI needs a licence (2026-10-20, `docs/design/DESIGN-TIERS.md` F4).** Apple Intelligence on this Mac is free. ChatGPT and Claude, the Claude API key and Ollama answer only with a licence. A stored choice and its sign-in are kept while unlicensed and used again once a licence is pasted; the chat then says "Answers now come from ChatGPT. What you ask leaves this Mac." and sends no turn typed before the key. This replaces the maintainer decision of 2026-10-17 that connecting was free.
- **The sign-in page is always the provider's own, in the browser.** Talos Labs never draws a field for a ChatGPT or Claude password, and never shows an API key field outside Developer mode. For Claude the sign-in belongs to Anthropic's own Claude Code program (section 9); Talos Labs starts it and never sees the result.
- **Honest about what is not available.** Each provider has policy conditions outside the maintainer's control (section 9). Both are offered in every build since the two sign-ins were verified live on 2026-10-17. A build that must not offer one sets `TALOS_CHATGPT_OFF` or `TALOS_CLAUDE_PLAN_OFF` to any value at build time; that provider is then shown as "Not available yet", never hidden and never faked.

## 1. Providers

| Your AI | Who can use it | How the connection works | Where the model runs |
|---|---|---|---|
| ChatGPT | ChatGPT Plus and Pro | "Sign in with ChatGPT" in the browser; the usage counts against the person's ChatGPT plan | OpenAI |
| Claude | Claude Pro and Max | Talos Labs fetches Anthropic's Claude Code program, starts its sign-in in the browser; the usage counts against the person's Claude plan | Anthropic |
| On this Mac | Apple silicon with Apple Intelligence on | nothing to connect (v0.2) | this Mac |

Developer mode only, unchanged from v0.2: Claude with an API key, Ollama at `127.0.0.1:11434`.

Free ChatGPT and free Claude plans are not covered by either route. The connect screen says which plans are needed before the person leaves for the browser.

## 2. Information architecture

**Guided shell.**

- "Explain this" (the v0.3 disclosure on batch, fix and show-me-where steps) gains a not-connected body (section 4). It is the main entry point. The disclosure is rendered whenever AI is not switched off, so a person with no AI connected still sees "Explain this" and learns there what it would take.
- A new guided screen, **Connect**, reached from the disclosure, from the end screen and from Settings. It is a screen in the guided shell, not a plan step: it has no progress line, it does not count, and leaving it returns to where the person was.
- The end screen gains one row, "Get things explained" (section 4), when nothing can explain, the build offers ChatGPT or Claude, and the person has not said "Not now" in the last 14 days.

**Expert shell.** The v0.2 `AiCard` gains the provider states in section 3. Ask's header sentence names the provider. Settings' "AI explanations" section becomes "Your AI" (section 5).

**Memory.** `GuidedMemory` gains `aiAskedAt: string | null` (ISO), written by "Not now" on the Connect screen and on the "Explain this" disclosure; the end-screen row only opens Connect. Only a date.

**Settings.** `explainer.provider` gains `"chatgpt"` and `"claude_plan"` (the Claude subscription through Claude Code); `"claude"` stays the Developer-mode API-key route and is never offered on the Connect screen. The Rust connect commands take exactly these two ids; `"apple"` is renamed in the UI to "On this Mac" and keeps its stored value. `explainer.aiEnabled` stays the one switch that turns AI off.

## 3. One state machine for every provider

`AiAvailability` (v0.2) grows so one `AiCard`, one Explain disclosure and one Settings row serve every provider.

As built with the chat (2026-10-17): the probe starts with the scan, and the home does not wait for it. `useAiLastAvailable` (`apps/desktop/src/scan/useAiLastAvailable.ts`) writes `memory.aiLastAvailable` on every settled probe (set on `available`, cleared on `not_connected`, `needs_sign_in`, `plan_not_eligible`, `not_offered`, `off`, AI off and a provider change, left alone on the passing states), and `landed()` reads the stored result to pick the chat or the plan (`docs/design/DESIGN-CHAT.md` section 2).

| state | meaning | who reports it |
|---|---|---|
| `available` | ready to explain | all |
| `not_connected` | no provider chosen, or the chosen one has no sign-in | chatgpt, claude |
| `connecting` | the browser is open for sign-in; for Claude also while the program is fetched | chatgpt, claude |
| `needs_sign_in` | the sign-in expired or was revoked | chatgpt, claude |
| `limit_reached` | the plan's allowance is used up for now; `until` when the provider says | chatgpt, claude |
| `plan_not_eligible` | the account's plan does not include this (a free ChatGPT or Claude account) | chatgpt, claude |
| `provider_unavailable` | the provider could not be reached or answered with an error | chatgpt, claude |
| `not_offered` | this build cannot offer the provider (section 9) | chatgpt, claude |
| `device_not_eligible`, `apple_intelligence_not_enabled`, `model_not_ready`, `helper_unavailable` | v0.2, unchanged | apple |
| `off` | the AI switch is off | all |

There is no locked state; availability is the only chrome.

Probes: ChatGPT and Claude are probed lazily when the first AI surface mounts, never during onboarding or the scan; while `connecting`, the webview polls `ai_connect_poll` on a flat 2 s interval regardless of window focus, for at most 10 min (`CONNECT_POLL_MS`, `CONNECT_TIMEOUT_MS` in `apps/desktop/src/scan/ai-connect.ts`); the poll is a local read of the Rust job, not a TCC call, so the permission flow's focus schedule is not used. An AI surface that reads `connecting` (a sign-in running, or one cancelled before the worker reported its end) re-probes at the same 2 s rate until the state settles, and one that reads `limit_reached` probes again at `until` (or after 5 min when the provider gave no time), so neither state is ever left stale.

## 4. Screens and copy

Every string below is under the v0.3 banned-word test (`apps/desktop/src/guided/copy.ts`). Rule ids are for this document only.

### "Explain this", not connected

The disclosure opens to:

> Talos Labs can explain each of these using the AI you already pay for, ChatGPT or Claude. Nothing to install and no extra cost.
> Connect my AI · Not now

"Connect my AI" opens the Connect screen. "Not now" closes the disclosure and writes `aiAskedAt`; the disclosure stays on later steps (it is small), but the end-screen row is skipped for 14 days.

On a Mac that can run Apple Intelligence (every state but `device_not_eligible`) the sentence ends "ChatGPT, Claude, or Apple Intelligence on this Mac."

### Connect

> **Which AI do you use?**
> I'll use it to explain what I find, in plain words. I send it a short summary of the check-up, never your files, passwords or your computer's name.
> ○ ChatGPT · Plus or Pro
> ○ Claude · Pro or Max
> ○ On this Mac · Apple Intelligence, no account
> [Connect ChatGPT]
> Not now

Rows are a `radiogroup` at `--text-guided-list` with the kit's 20 px icon slot (kit `extensions` for ChatGPT and Claude until the maintainer approves provider marks; kit `mac` for On this Mac). The primary's label follows the selection: "Connect ChatGPT", "Connect Claude", "Use this Mac". The default selection is the first row that is not `not_offered`; a `not_offered` row is disabled and reads "Not available yet" in place of its plan line. "On this Mac" is hidden on a Mac that reports `device_not_eligible`; when it is the only row, the screen is not offered at all and the v0.2 honest card shows instead.

Provider marks: the design uses the names "ChatGPT" and "Claude" as plain text. Logos are not used until their trademark terms have been read; the kit's own icons carry the rows.

"Use this Mac" sets the provider to `apple` and returns with the tick "Done. I'll explain things on this Mac." The Apple Intelligence states (`apple_intelligence_not_enabled` and so on) then render as in v0.2.

### Connecting, ChatGPT

> **I've opened ChatGPT in your browser.**
> Sign in there and say yes when it asks. Then come back here.
> ⟳ I'll notice when you're done.
> Cancel

The spinner line is `role="status"`. The browser page is OpenAI's own. On return with a token: tick, "Done. ChatGPT is connected.", 1400 ms, then back to the screen the person came from (the step's disclosure now open and streaming, the end screen, or Settings).

### Connecting, Claude

Two status lines, in order, because the program may have to be fetched first:

> **Getting Claude ready.**
> I'm fetching Claude's own helper from Anthropic. This happens once.
> ⟳ About a minute.

then

> **I've opened Claude in your browser.**
> Sign in there and say yes when it asks. Then come back here.
> ⟳ I'll notice when you're done.
> Cancel

The fetch shows no percentage (section 9 says why). A fetch that fails: "**I couldn't fetch Claude's helper.** Check your internet connection and try again." with Try again · Not now. When the helper is already on the Mac the first screen is skipped.

### Connect failures

| state after the attempt | headline | sentence | button · link |
|---|---|---|---|
| the browser page was closed, or Cancel | You stopped before signing in. | Nothing was connected. | Try again · Not now |
| `plan_not_eligible` | That account's plan doesn't include this. | ChatGPT Plus or Pro is needed. (or: Claude Pro or Max is needed.) | Choose another · Not now |
| `provider_unavailable` | ChatGPT didn't answer. | Nothing was connected. Try again in a little while. | Try again · Not now |
| 10 min with no return | I stopped waiting. | Nothing was connected. | Try again · Not now |

"Choose another" returns to the Connect screen with the failed row still selectable. "Not now" writes `aiAskedAt` and goes back.

### Explain, after connecting

The v0.3 panel, with the model text streaming field by field and the Stop link. The badge under the text names the provider: "Written by ChatGPT. Not verified." / "Written by Claude. Not verified." / the v0.2 "Written on this Mac by Apple Intelligence. Not verified."

When the state changes under the person, the panel body says so in one line with one text button:

| state | line | button |
|---|---|---|
| `needs_sign_in` | ChatGPT signed me out. | Sign in again |
| `limit_reached` | Your ChatGPT allowance is used up for now. It comes back on its own. (with `until`: "It comes back at 18:00.") | none |
| `provider_unavailable` | ChatGPT didn't answer. | Try again |
| `not_offered` | ChatGPT isn't available in this version yet. (shown only when no other AI can be connected; otherwise the not-connected body above) | none |

The authored explanation (`whyItMatters` from the catalogue) is always shown on the Details screen, so a failed AI never leaves the person with nothing.

### End screen row

Under the groups of the v0.3 end screen and before "Check again", when nothing can explain (`not_connected`, `plan_not_eligible`, `not_offered`, or On this Mac on a Mac that reports `device_not_eligible`), at least one of ChatGPT or Claude is offered by this build, and `aiAskedAt` is absent or older than 14 days:

> Get things explained · Connect the AI you already use ›

One `button.guided-end-row` with the kit `extensions` icon. It opens Connect; Connect's "Not now" writes `aiAskedAt`. The row is never the "Do this next" card.

### Paywall step

Superseded on 2026-10-20 (`docs/design/DESIGN-TIERS.md`): no paywall screen is drawn and the price is EUR 39 a year. The free version counts what it does not name in one line with "Unlock", which opens the licence field in place. Kept below as history.

Copy pass of 2026-10-20 for the AI surfaces (`docs/design/DESIGN-TIERS.md` 1.11): `CONNECT.fullVersion` ("Plus or Pro, in the full version", "Pro or Max, in the full version"), `CONNECT.freeNote`, `CONNECT.billed`, `CHAT.lines.nowRemote`, `CHAT.noAiAppleOff`, `CHAT.noAiStored`, `CHAT.noAiFull`, `CHAT.noAiNone`, and lane A's `YOUR_AI.storedFree`, `FREE_LINE`, `PAID_LINE` and `PAID_LINE_NO_AI`.

The v0.3 paywall names the watch and the price. `£PRICE` becomes `€24 a year`. The AI is not mentioned: it is free once connected (owner decision 2026-10-17).

> **There are 4 more things to fix.**
> The full version does them all and keeps an eye on your Mac from the menu bar.
> • (the locked headlines, as in v0.3)
> [Buy the full version, €24 a year]
> [Paste your licence key          ]
> Not now

The v0.3 sentence "One payment, yours to keep." is removed, because the price is yearly. The shop page and the FAQ in the design kit's `website/` say "one-time purchase" and "no subscription"; they are wrong under this price and must be rewritten with the maintainer's final wording before launch (section 10).

### Ask

The header sentence: "Questions are answered from this report only. Answered by ChatGPT. Not verified." The composer is disabled with the Connect row above it when `not_connected`: "Connect your AI to ask questions." with a Connect button (expert shell, so a real button is allowed). Everything else is v0.2.

### Overview `AiCard`

| state | copy | action |
|---|---|---|
| `not_connected` | "Get the order explained by the AI you already use." | Connect my AI |
| `connecting` | "Waiting for you to sign in to ChatGPT in your browser." | Cancel |
| `needs_sign_in` | "ChatGPT signed me out." | Sign in again |
| `limit_reached` | "Your ChatGPT allowance is used up for now. It comes back on its own." | none |
| `plan_not_eligible` | "That ChatGPT account's plan doesn't include this. Plus or Pro is needed." | Choose another |
| `provider_unavailable` | "ChatGPT didn't answer." | Try again |
| `not_offered` | "ChatGPT isn't available in this version yet." | Choose another |

The v0.2 rows for the Apple states, `available_idle`, `streaming`, `ready` and `failed` are unchanged. "Connect my AI" and "Choose another" open the Connect screen in the guided shell and return to the Overview afterwards.

## 5. Settings: "Your AI"

Replaces the v0.2 "AI explanations" section, in the same grouped style.

1. Row "Your AI": the provider name and a status pill: "Connected", "Needs sign-in", "Limit reached", "Not connected", "Ready" (On this Mac), "Not available yet". Trailing button: "Change" (opens Connect), and "Disconnect" when a ChatGPT or Claude sign-in exists. Disconnect clears the stored sign-in on this Mac (and, for Claude, Claude Code's own stored sign-in in Talos Labs' config folder); it does not delete the fetched program. A Disconnect the Mac refuses (the logout failed, or the sign-in is still reported afterwards) keeps the pill and the button as they were and adds one line under them: "The sign-in couldn't be cleared. Try again."; it is not reported as a provider outage.
2. Switch "Explain things with my AI" (`explainer.aiEnabled`). Off hides every AI surface, as in v0.2. A finished Connect or On this Mac turns the switch on: connecting is the person's request to use an AI, and the Connect screen stays reachable through Change while the switch is off (the v0.1 "none" migration lands there), so the provider is never written with every surface hidden.
3. One sentence: "Talos Labs sends your AI a short summary of the check-up: which things passed or failed, and how you use your Mac. Never file names, paths, passwords or your computer's name."
4. Developer mode: the provider radios list On this Mac, ChatGPT, Claude, Claude API key and Local Ollama; ChatGPT gains a Model id field (empty uses the account's first model, as returned by `chatgpt_token`); the Keychain API key field and the Claude and Ollama model ids are unchanged. A new read-only line shows the fetched Claude Code version and its signing identity, and the ChatGPT client id.

The About section's privacy sentence becomes conditional (section 7).

## 6. What the provider receives

Unchanged: the derived document from `packages/core/src/explainer/context.ts` (rule ids, statuses, severities, points, counts, enum values, the profile) plus the catalogue text for the rules involved. No path, process name, share name, file name, hostname or account name. The canary test in `packages/core` keeps proving it, and now runs against the ChatGPT and Claude adapters too. Output is schema-checked and command-text-checked before it is shown, and a rejected output removes the partial text and keeps the authored explanation, as in v0.2.

Two things are new and must be in the privacy page: the summary leaves the Mac, and the provider sees that the person uses Talos Labs. ChatGPT also records the app under the person's ChatGPT settings, where they can limit or remove it.

## 7. The privacy sentence

"Nothing leaves your Mac" is true for the check-up and the fixes, and true for AI only with On this Mac. The copy becomes:

- Welcome body (v0.3): unchanged, "I'll look at your Mac's safety settings and fix what I can. Nothing leaves your Mac." The check-up has not involved AI yet, and the Connect screen says what will be sent before anything is.
- Connect screen: the sentence in section 4.
- Settings and About: "Your check-up and your fixes never leave this Mac. With ChatGPT or Claude connected, Talos Labs sends them a short summary of the results and nothing else." With On this Mac: the v0.2 sentence.
- README, the website home, privacy page and FAQ: the same two-part statement. The FAQ answer "Does Talos Labs upload my report? No." is rewritten: the report is never uploaded; a summary is sent to the AI the person chose, and only then.

## 8. Rules

- The person signs in on the provider's own page in the browser. Talos Labs never draws a password field for ChatGPT, Claude or the Mac, and never shows an API key field outside Developer mode.
- One provider at a time. Switching replaces.
- AI is never on the path. No step, scan or fix waits on a connection, an explanation or a probe.
- Every AI text carries the provider's name as hidden text and the 2 px rule; the disclaimer is said once, at connect time (DESIGN-ITERATION-5 section 6).
- The app is complete with AI off, as in v0.2 and v0.3.
- No nagging: the end-screen row and the disclosure's "Not now" are honoured for 14 days; there is no banner, notification or badge about AI.
- Both providers are offered in every build. A build compiled with `TALOS_CHATGPT_OFF` or `TALOS_CLAUDE_PLAN_OFF` set to any value shows that provider as "Not available yet", never hidden and never pretended.
- Plan limits are the provider's. Talos Labs shows the state and never retries on its own more than once.

## 9. Routes, for the implementers

Facts checked on 2026-10-16. Both routes have conditions outside the maintainer's control; the maintainer has chosen not to pursue approvals before the product works. The design therefore holds a `not_offered` state per provider so a build can ship with either one switched off. Since 2026-10-17 both are on by default and the switch is a kill switch: `TALOS_CHATGPT_OFF` or `TALOS_CLAUDE_PLAN_OFF` set to any value at build time.

**ChatGPT: Sign in with ChatGPT with plan usage.** Announced by OpenAI at DevDay 2026-09-29 for ChatGPT Plus and Pro. Desktop flow: OpenID Connect with PKCE (`S256`), loopback redirect on `127.0.0.1` (for example `http://127.0.0.1:1455/auth/callback`), scopes `openid profile email offline_access resource.invoke chatgpt.tokens.use.direct`, first registration with `client_id=dynamic_agent_client` and `agent_name_hint` set to the app name, after which the callback returns an issued `oaiapp_…` client id to store. Inference: `POST https://api.openai.com/v1/responses` with `Authorization: Bearer <access_token>`, `"store": false`, `"stream": true`, a model from the account's model list; wait for `response.completed`. Built: Rust owns the whole flow (`ai/chatgpt_oauth.rs`): PKCE, the loopback listener, the code exchange, the refresh and a private atomic credential file at `<app data>/chatgpt-auth/credentials.json` (0600, directory 0700). Legacy Keychain migration is silent and attempted once. No Mac password is stored. The webview's `secret_*` commands accept only `anthropic_api_key`; the ChatGPT adapter asks `chatgpt_token` for a current access token per request and drops it after the call. The default transport now streams through native fixed-origin HTTP to avoid WebKit network failures. Condition: open-source apps are self-serve; a closed-source, paid app needs OpenAI's approval in a limited trial. The sign-in was verified live on this Mac on 2026-10-17. Built: `chatgpt_oauth::offered()` is true in every build unless `TALOS_CHATGPT_OFF` was set to any value at build time (`option_env!("TALOS_CHATGPT_OFF").is_none()`); under the kill switch the row is `not_offered`, `ai_connect_start` answers `not_offered`, `chatgpt_token` refuses, and the Rust watch caller `chatgpt_watch::call` answers `not_offered` before any credential read. Docs: `https://developers.openai.com/siwc/quickstart`, `/siwc/token-sharing-open-source/sign-in`, `/siwc/token-sharing-open-source/models-and-inference`.

**Claude: the person's own Claude Code, signed in with their plan.** Anthropic allows a product to run the unmodified Claude Code binary with the end user's own subscription under its Commercial Terms, and forbids apps that offer a Claude.ai login of their own, route plan credentials, or hold Claude tokens (`https://code.claude.com/docs/en/legal-and-compliance`, "Authentication and credential use"; `https://support.claude.com/en/articles/15036540`, updated 2026-10-07). Talos Labs therefore: uses a signed Claude Code already under `~/.local/share/claude/versions` or `~/.local/bin/claude` read-only, or fetches the stable build at run time from `https://downloads.claude.ai/claude-code-releases` (`/stable`, `/<version>/manifest.json`, `/<version>/<platform>/claude`) into `<app data>/claude-code/versions/<version>`, checking the manifest's sha256; verifies `Developer ID Application: Anthropic PBC (Q6L2SF6YDW)` with `codesign` before every launch; runs it with `CLAUDE_CONFIG_DIR` pointing at a Talos-owned folder so the person's own Claude Code setup never loads; starts `claude auth login` as a plain child with piped stdin and stdout (no pty) so the browser opens and the stored sign-in lands in that folder; reads `claude auth status` (`authMethod: "claude.ai"`) as the probe. Explanations run `claude -p --safe-mode --disable-slash-commands --tools "" --allowedTools StructuredOutput --strict-mcp-config --system-prompt <talos> --max-turns 2 --no-session-persistence --permission-prompts none --permission-mode default --output-format stream-json --verbose --include-partial-messages --json-schema <schema>` in an empty temporary directory, which was verified on Claude Code 2.1.287 on 2026-10-16: the only tool loaded is `StructuredOutput`, no MCP servers, no slash commands, no session file written, text streams as `content_block_delta`, exit 0 with `structured_output` matching the schema. `--permission-mode default` was added after the 2.1.287 check because the default "auto" mode sends a classifier context naming the config and home folders. `--bare` cannot be used because it ignores the plan sign-in. Minimum version 2.1.259 (`--permission-prompts`). Conditions: whether an app may start the sign-in for the person is not confirmed by Anthropic; the maintainer has chosen not to ask yet. The sign-in was verified live on this Mac on 2026-10-17. Built: `claude_code::offered()` is true in every build unless `TALOS_CLAUDE_PLAN_OFF` was set to any value at build time (`option_env!("TALOS_CLAUDE_PLAN_OFF").is_none()`); under the kill switch the row is `not_offered` and `ai_connect_start` and `claude_generate` refuse with `not_offered`. The fetch has no reliable size, hence no percentage.

**Chat session (built 2026-10-17).** The chat keeps one Claude Code process alive across turns instead of spawning one per turn (`ChatSession` in `ai/claude_code.rs`). The flag set is the explanation set with `--input-format stream-json` after `--output-format stream-json` (`chat_args`); `--max-turns 2` applies per queued message in that mode. One process per chat, one per person: three commands, `claude_chat_warm` (starts the process for the given instructions when none is alive; never takes the busy slot; refuses on the credential gate, a cached error or no cached sign-in), `claude_chat_turn` (one JSON user line on stdin, the stream back on `ai:stream`, the same payloads as `claude_generate`) and `claude_chat_end`; `claude_cancel` is shared. Limits (`ChatLimits::DEFAULT`): 3 turns, 10 min idle, 30 min in all; then, on a changed prompt or schema, after a cancel, a timeout, an error, or a stream that ended without a result, the process is ended and the next turn respawns (the webview warms right after each settled turn, so the respawn happens while the person reads). Cancel is an interrupt control line, then a closed stdin, then SIGKILL after 2 s. Every spawn runs both codesign checks (`locate`, `verify` right before `spawn`) and gets its own 0700 run dir under `/private/tmp`, held for the process lifetime. The user line is `{"type":"user","message":{"role":"user","content":<claudePromptFor(chatTurns(input))>},"parent_tool_use_id":null,"uuid":<v4>,"client_composed":true}`; a `result` ends the turn only when its `user_message_uuid` names that uuid or is absent. A credential gate (`chat_gate`) refuses warm, turn and spawn while a sign-in or sign-out runs, and both end the session first and last. `RunEvent::Exit` ends the session on the kill path. Observed on 2.1.287 with the local recorder (ignored test `chat_session_recorder_answers_two_messages_over_one_process`, 2026-10-18): no request before the first user line; one POST per message, the StructuredOutput call ends the turn with no second request; a `structured_output` result per message with `user_message_uuid` echoing the sent uuid and `client_composed` delivering the envelope verbatim; `system/init.capabilities` names `interrupt_receipt_v1`; an interrupt during a stalled POST yielded the interrupted turn's result in under 50 ms, and the process exited within 50 ms of stdin closing; idle RSS about 190 MB; `sessions/<pid>.json` removed by Claude Code itself on a clean exit; POST bodies of 2,291, 2,683 and 2,779 bytes for messages 1 to 3 with a one-line envelope, since the process resends its transcript (message 1's envelope and tool call appear again in POSTs 2 and 3). On the warm process the second message's first `ai:stream` event came 34 ms after the stdin write and the turn settled in 39 ms (the recorder answers at once, so this is the pipe and Claude Code overhead with no model time; the first message on the same process took 58 ms to its first event). `claude_generate` stays the per-call path for explain, prioritise, ask and the watch judge. A turn registers its cancel flag before it takes the session lock (2026-10-18): an end or a cancel that lands during the cold spawn, about 1 s of codesign and process start, ends the turn as `cancelled` before its first line is sent, so `claude_chat_end`, sign-in and sign-out no longer wait out the whole turn when they land in that window (test `an_end_chat_during_a_cold_spawn_cancels_the_turn_at_once`). Children handed to end threads are listed by pid until reaped (`ending`), and `end_chat_now` kills every listed child after it takes the lock, so a quit during a turn leaves no process behind; a child that `alive()` has already reaped is handed off without being listed, since its pid is free for reuse and must never be signalled (tests `a_listed_ending_pid_is_never_a_reaped_child`, `a_child_reaped_before_hand_off_is_never_listed`) (test `the_exit_hook_kills_a_child_handed_to_an_end_thread`, 2026-10-18). The adapter's `off()` maps to `claude_chat_end` for the AI switch and the provider change; a turn in flight then settles as `cancelled` without warming the next process (a `stopped` latch, cleared by the port's `warm()` and `reset()`, 2026-10-18). A `system/api_retry` line for `authentication_failed` ends a chat turn as `needs_sign_in` only from `attempt` 2 (`AUTH_RETRY_GIVE_UP`, 2026-10-18): Claude Code refreshes an expired plan token and retries after the first, so the first is waited out and the turn completes when the refresh worked; a second failure, or a result line with `api_error_status` 401, is what caches `needs_sign_in` (tests `one_auth_retry_is_waited_out_and_the_turn_completes`, `a_second_auth_retry_ends_the_turn_as_needs_sign_in_and_the_session`). A turn sent right after a Stop never answers `busy` (2026-10-18): the adapter resolves the stopped turn as soon as it fires `claude_cancel`, so the next `claude_chat_turn` can reach `take_slot` while the cancelled turn still holds the slot, one 50 ms poll on a warm process and up to the spawn on a cold one; `take_slot` now treats a holder whose cancel flag is already set like a yielding watch call and waits up to `YIELD_WAIT` for the slot (tests `a_turn_sent_right_after_a_cancel_waits_for_the_slot_instead_of_busy`, `a_turn_sent_after_a_cancel_during_a_cold_spawn_waits_for_the_slot`). Re-run on 2026-10-18 on 2.1.287: 59 ms to the first event on the cold first message, 19 ms on the warm second, idle RSS 191 MB, interrupt plus end in 43 ms, no session file left; `ExplainerPort` gained the optional `warm`, `reset` and `off` members the adapter implements.

**Not chosen.** Codex CLI as a route for ChatGPT (would need an install and has no stated policy for commercial apps); Talos as a connector inside ChatGPT or Claude (the conversation would happen in their app); a Talos-hosted AI service (needs a server and an account, which the product does not have).

## 10. Copy that must change elsewhere

- `readme.md`: "the AI runs on this Mac" and "Nothing leaves" (section 7); "a desktop app you buy once" and the "Free and paid" section (yearly price; the AI free once connected, the menu bar watch in the full version). Done 2026-10-17.
- `docs/LICENSING.md`: the yearly price; `Feature` is `all_fixes`, `recheck`, `watch`; the day-366 behaviour is an open decision. Done 2026-10-17.
- `docs/design/SECURITY-DETAILS.md`: the two new network destinations and the private OAuth credential file for ChatGPT.
- Design kit `website/shop.html`, `faq.html` and `index.html`: "one-time purchase", "no subscription", "£0", "Price to be confirmed"; the home page's AI claim ("optional on-device AI"). The free list names explanations, the suggested order and Ask with the AI you already use; the full version names the menu bar watch and not the AI. Done 2026-10-17; the kit stays the designer's deliverable.
- `docs/archive/DESIGN-BRIEF.md` is superseded by the kit and by this document; a note at its top says so.

## 11. Tests and shots

- `copy.test.ts`: every new guided string under the banned-word test.
- Core: the canary test against the ChatGPT and Claude adapters; a schema test for the stream parser of each.
- Desktop: `AiCard` renders every state in section 3; the Connect screen's radio group, disabled `not_offered` row, and label change; `aiAskedAt` honoured for 14 days on the end screen; Disconnect invokes `ai_disconnect` for the current provider and the Settings pill reads "Not connected" (demo); the Rust test deletes the four ChatGPT token items and keeps the client id.
- Rust: signature check refuses an unsigned or differently signed binary; `CLAUDE_CONFIG_DIR` is set on every spawn; the spawn uses no shell.
- Harness, demo mode, light and dark, 900 and 1100: `guided-connect`, `guided-connect-chatgpt-waiting`, `guided-connect-claude-fetching`, `guided-connect-done`, `guided-connect-failed-*`, `guided-explain-not-connected`, `guided-end-connect-row`, `guided-paywall-yearly`, `settings-your-ai-*`, `ask-not-connected`, `overview-ai-*`. axe on each.
- Only on a real Mac: the real ChatGPT sign-in (needs the issued client id), the Claude fetch and sign-in, `codesign` on the fetched binary.

## 12. Out of scope

Payment and the licence year's end; Windows and Linux; provider logos; Codex, Gemini and other providers; a Talos-hosted service; using the AI to decide what to fix (the plan stays a pure function).
