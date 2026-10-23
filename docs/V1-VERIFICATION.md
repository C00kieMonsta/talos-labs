# V1 verification

Checked on 2026-10-22, above 63e1137 with uncommitted changes. Nothing was committed or pushed. The release remains blocked by the account, legal and hardware checks below.

Later UI work on 2026-10-22 follows DESIGN-MOVE-ASIDE as well as this design map. See [UI-DESIGN-REVIEW](UI-DESIGN-REVIEW.md) for the move and restore screens, alert clarification, focus fixes and current UI checks. The original malware-placeholder note below predates that plan. The separate session the owner identified owns the engine and adapters.

## Which design applies

The 2026-10-23 Home V2 and Mineral audit is recorded in [UI-DESIGN-REVIEW](UI-DESIGN-REVIEW.md). It fixes wrapped draft sizing, off-screen stacked watch alerts and stale panel fades. Its browser checks do not close the native gates below.

The second 2026-10-23 pass in that report fixes provider-readiness races and adds failure recovery checks in Chrome and WebKit. The installed app has been replaced and now passes strict signature checks. Accessibility access permits native typed rescan, Full check-up, Back and watcher cancellation. These checks supersede the older Accessibility denial for those flows. Live AI, actual setting changes and the remaining native release gates stay open.

The 2026-10-23 containment corrections in [DESIGN-LOCAL-PROTECTION](DESIGN-LOCAL-PROTECTION.md) override the earlier wired Firewall routes and reconnect instructions. Its file scanner, embedded model and system extensions remain proposals. They are not V1 capabilities.

The design files contain several generations of the app. They cannot all apply at once. Use the latest owner decisions and each document's final "As built" section. DESIGN-TIERS and DESIGN-V1-NO-ADMIN override earlier prices, free features and administrator fixes. DESIGN-HOME-V2 and DESIGN-SIMPLE override the old welcome/plan/step/end flow. The ChatGPT protocol correction dated 2026-10-22 overrides older wire examples.

The table maps every DESIGN file to the checks that cover its current V1 behavior. A passing automated test does not close its real-Mac or account gate.

| Design | Current verification |
|---|---|
| [DESIGN.md](DESIGN.md) | Collector/schema contracts, all rule evaluations, score invariants, redaction and canary tests. Native collection and evaluation on this Mac. |
| [DESIGN-V02.md](DESIGN-V02.md) | Fix preview/apply/input contracts, licence validation and sidecar protocol tests. Native login-item preview/apply/recheck. Privileged fixes are superseded for V1. |
| [DESIGN-V03.md](DESIGN-V03.md) | Guided plan, tally, memory and recheck tests. The removed walkthrough is historical; the current home and guided walks pass. |
| [DESIGN-BRIEF.md](DESIGN-BRIEF.md) | Superseded by Mineral and later UI designs. Historical screen counts and prices are not V1 requirements. |
| [DESIGN-MINERAL.md](DESIGN-MINERAL.md) | Icon and token tests, both colour schemes, contrast measurements and accessibility walks. |
| [DESIGN-WARMTH.md](DESIGN-WARMTH.md) | Home, urgency, hero and contrast checks in the browser walks. Superseded end-screen layouts are not restored. |
| [DESIGN-PLAYFUL.md](DESIGN-PLAYFUL.md) | Motion and reduced-motion measurements pass. The smoke script lists the four removed or separately covered moments it skips. |
| [DESIGN-SIMPLE.md](DESIGN-SIMPLE.md) | Home, settings, watch, chat and removal tests. All seven UI walks pass. Later home, tiers and no-admin changes take precedence. |
| [DESIGN-HOME-V2.md](DESIGN-HOME-V2.md) | Panel/chat layouts, short and wide windows, counts and navigation in unit, Chrome and WebKit checks. Native welcome, check-up, home and full check-up inspected. |
| [DESIGN-TIERS.md](DESIGN-TIERS.md) | Licence gates, hidden findings, free manual guidance, provider gating and count invariants. Native licensed home shows consistent fix and set-aside counts. Shop source and release gates use EUR 39 including VAT. |
| [DESIGN-V1-NO-ADMIN.md](DESIGN-V1-NO-ADMIN.md) | Closed catalogue and no-shell/no-root tests pass. Native route probes and login-item engine test pass. Row 50 stays unverified until the remaining app routes and real setting changes are checked. |
| [DESIGN-AI.md](DESIGN-AI.md) | Provider adapters, OAuth, token rotation, redaction, streaming and failure tests. Both Swift architectures build. Native Apple Intelligence reports model_not_ready. Live ChatGPT is blocked before HTTP by the credential read. |
| [DESIGN-AI-PRESENCE.md](DESIGN-AI-PRESENCE.md) | Reading generation, cache, budget, schema and surface tests; AI and daily walks. Live readings remain open. |
| [DESIGN-CHAT.md](DESIGN-CHAT.md) | Grammar, queues, cancellation, validation, route survival and busy handling tests; 424 chat screenshots. Native app collection and rendered reports were inspected. GUI automation was denied Accessibility access; typed rescan and live C1/C3 provider checks remain open. |
| [DESIGN-CHAT-UI.md](DESIGN-CHAT-UI.md) | Transcript, composer, card and live-region tests; chat walk, motion and WebKit checks. Native VoiceOver remains open. |
| [DESIGN-ACCEPT.md](DESIGN-ACCEPT.md) | Memory parsing, tally/score invariants, undo and count tests; 24 accept screenshots. Long-term use on the owner's Mac remains open. |
| [DESIGN-DAILY.md](DESIGN-DAILY.md) | Date boundaries, history reducers, readings, storage and shared Rust fixtures; 65 daily screenshots. Multi-day native use and a live daily reading remain open. |
| [DESIGN-JOURNAL.md](DESIGN-JOURNAL.md) | Storage, schema, redaction, scope and export tests. Native scans record reports. A coverage answer from a multi-day journal remains open. |
| [DESIGN-WATCH.md](DESIGN-WATCH.md) | Scheduling, baselines, model gates, verdict validation and fixture parity tests. The native sweep runs every probe. The ChatGPT watch now requires a completed stream. Signed notifications and live model calls remain open. |
| [DESIGN-WATCH-WINDOW.md](DESIGN-WATCH-WINDOW.md) | Window height, navigation, copy and judge-currency tests; watch screenshots and motion checks. Native corners, notification taps and the signed build remain open. |
| [DESIGN-THREATS-V2.md](DESIGN-THREATS-V2.md) | Closed signal/probe sets, parsers, gates, coverage and canary tests; real read-only probe sweep. Revoked-signature, Spotlight-off and other machine-state cases remain open. |
| [DESIGN-AGENT.md](DESIGN-AGENT.md) | Activity, intent, investigation, cap, recheck, recipe and write-up tests; chat/watch walks. A complete native fishy flow remains open. |
| [DESIGN-ITERATION-4.md](DESIGN-ITERATION-4.md) | Integration index for chat UI, agent, threats, daily and motion. The owning designs above supply the checks. |
| [DESIGN-ITERATION-5.md](DESIGN-ITERATION-5.md) | Code blocks, recipes, gates, plain copy, layout, permissions and login-item tests. The former administrator path is superseded. |
| [DESIGN-ADMIN-DIALOG.md](DESIGN-ADMIN-DIALOG.md) | Historical. Its privileged implementation is removed; V1's no-root contracts verify that boundary. |
| [DESIGN-FIX-017.md](DESIGN-FIX-017.md) | Historical. TL-MAC-017 is manual in V1; the writer and Undo are removed. |
| [DESIGN-ADMIN-HELPER.md](DESIGN-ADMIN-HELPER.md) | Post-V1 design. Not implemented. Requires owner review and a Developer ID identity. |
| [DESIGN-PLATFORMS.md](DESIGN-PLATFORMS.md) | Post-V1 Windows design. No Windows implementation or machine check is claimed. Linux remains deferred. |

## Completed checks

| Check | Result |
|---|---|
| Node | 22.18.0 for final app and shop tests, typechecks and web builds |
| Core tests | 96 files, 1,154 passed |
| Desktop tests | 141 files, 1,860 passed |
| Rust default tests | 636 passed; 12 opt-in tests excluded |
| Native opt-in tests | 11 passed; signed netstat test excluded because no Developer ID identity exists |
| Typechecks | core, desktop, QA, shop backend and shop admin pass |
| Clippy and rustfmt | clean, including both native QA examples |
| UI walks | expert 241, guided 94, AI 132, watch 173, accept 24, chat 424, daily 65 screenshots; all exit 0 |
| Accessibility | axe: 0 violations |
| Motion, WebKit, contrast | pass |
| Production web builds | desktop and shop pass |
| Universal app and DMG | optimized 0.1.0 QA build succeeds; both bundled executables contain x86_64 and arm64 |
| Bundle integrity | codesign deep/strict verification and DMG checksum pass; only talos-desktop and talos-ai are bundled |
| DMG layout | Finder reports a 660 x 400 icon-view window; app at 180,236 and Applications at 480,236 |
| Signing | ad hoc with hardened runtime and the Apple-events entitlement; no Developer ID or notarisation; Gatekeeper rejects this QA artifact |
| Swift helper | universal file contains x86_64 and arm64; the bundled helper starts and returns model_not_ready |
| Native collector | all 17 sections complete; 16 readable, listeners permission_denied |
| Native TL-MAC-025 | production preview, apply and recheck pass; original login-item list preserved |
| Native GUI automation | blocked by macOS Accessibility denial (-25211); no automated input or pane-flow pass claimed |
| Live provider probes | ChatGPT fails at the credential read before HTTP; Claude reports NotConnected in the existing Talos configuration |
| Backup restore instructions | verified using a generated throwaway key; matching restore passes, wrong public key and corrupt ciphertext fail |
| Public shop | six pages return HTTP 200; EUR 39 copy is live, but checkout/download placeholders and legal draft decisions remain |
| Shop regressions | 35 backend/repository/controller tests and 9 admin tests pass |
| Version and notices | version fields agree at 0.1.0; notices regenerate without a source diff |

Browser checks use fixture-backed demo adapters. The native collector, helper, login-item test and app inspection are separate evidence. They do not turn mock AI responses into verified live provider behavior.

## Corrections made during this pass

- The watch walk still expected three old Firewall instructions. Its checks now match Network > Firewall, the route already verified on this Mac.
- ChatGPT plan usage now omits max_output_tokens and requires streaming on both transports. Rust accepts a watch verdict only from response.completed. Partial, incomplete, failed and interrupted streams cannot produce a verdict. Refresh includes the required resource parameter. Request fixtures and design docs agree.
- In aboxho, a payment retry cannot issue or resend a refunded key. Refunds arriving during signing are checked before delivery. Email completion updates only email fields, so it cannot overwrite revocation. A refund with no matching payment asks for a retry. A signed event that cannot be parsed is not acknowledged as received.
- The draft licence and changelog now describe the current free tier, five user-level fixes, EUR 39 including VAT and continued paid features in eligible builds after the year ends. Other legal placeholders remain for review.

The refund regressions failed in four cases before the fix and pass after it. They exercise delivery ordering and sends that complete or fail during a refund. The DynamoDB contract checks consistent reads and email-only updates. These are local tests, not a live Creem purchase.

## Release gates still open

| Gate | Required input or evidence |
|---|---|
| Licence-signing key backup | Owner's password manager and encrypted offline drive/path. No backup has been made. No private key was printed. |
| Developer ID and notarisation | Owner chose Talos Labs Technologies Ltd, an England and Wales limited company to be formed, and Apple Organization membership on 2026-10-22. Incorporation, D-U-N-S and enrolment come before the certificate and notarisation. No business or paid membership exists yet. The local identity search and GitHub release-secret list are empty. See SIGNING.md. |
| AWS setup | Complete production_signed browser SSO. The earlier authorization expired; live stacks, SSM and SES setup remain unverified. The public shop pages respond, but their checkout/download links are placeholders and legal draft decisions remain. |
| Creem and email | Product ids, EUR 39 tax-inclusive checkout, webhook secret, SES production access, DKIM, mailbox and a real test-mode purchase/replay/refund. |
| Legal pages | Form the owner-selected Talos Labs Technologies Ltd and confirm its company number, registered office, jurisdiction and email. The name checker found no exact match; the name is not reserved or trademark-cleared. Cisco lists Talos as a registered mark and uses it for cybersecurity; the brand question needs review. See DISTRIBUTION.md. Seats/devices, refund period and legal approval remain open. CIS references remain pending the owner's choice. The accepted decision to offer ChatGPT and Claude is preserved. |
| Release version and GitHub workflow | Owner chooses the version, reviews, commits and pushes. This agent will not commit, push or create a tag. The workflow cannot validate uncommitted local changes. |
| Real-Mac release behavior | Remaining app-triggered pane routes, a pane watcher observing a setting change, the other in-app fixes, signed notifications/taps, menu window corners, live AI readings and chat C1/C3, a complete fishy flow, and Gatekeeper on a second Mac. |

The malware features remain a research placeholder. No result from the separate research workflow has been supplied. They are not represented as built or tested.

## Evidence

Logs, built demo assets and screenshots are under `/private/tmp/talos-v1-qa-20261022`, with owner-only directory access. The QA app and DMG are under `apps/desktop/src-tauri/target-check/universal-apple-darwin/release/bundle/`. Their version is 0.1.0; no release version was chosen or bumped. The source report is [QA-REPORT.md](QA-REPORT.md). Backup preparation is in [KEY-BACKUP.md](KEY-BACKUP.md); it has not copied the real key. Account setup is in [RELEASE.md](RELEASE.md), [SIGNING.md](SIGNING.md) and aboxho `docs/taloslabs-go-live.md`.

Provider contracts re-read on 2026-10-22: [OpenAI preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions), [Creem webhooks](https://docs.creem.io/code/webhooks).
