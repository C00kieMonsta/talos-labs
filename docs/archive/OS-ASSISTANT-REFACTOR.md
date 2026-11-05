# Talos as a security OS assistant

> Historical reference. This document records an earlier design or validation run. It is not the current setup or release policy. Start with the [documentation index](../README.md).

Research and implementation plan, 28 October 2026.

The four-hour follow-up on 29 October adds non-blocking startup, Gmail account review and proactive briefings. Its implementation and validation record is below. Earlier pasted-message restrictions describe the previous delivery, not the new, separately consented Gmail AI task.

Work window: 23:30:09 UTC on 28 October to 02:30:09 UTC on 29 October 2026. the maintainer requested research, a refactor plan, and three hours of implementation and QA. Git changes remain uncommitted. This document distinguishes implemented work from the proposed direction.

## What the comparison shows

| Product | Documented pattern | What Talos should take from it |
|---|---|---|
| Alexandria Ambient | The product presents capture, readable activity, memory relationships and agent handoffs. Its public Bridge handles local pairing, sign-in, diagnostics and encrypted inference egress. The repository is an export of the Bridge, not the complete capture or memory system. | Build an inspectable local security memory and retrieve evidence before answering. Give actions to a separate, bounded executor. Do not infer a full architecture from the public Bridge. |
| Screenpipe | Its documentation exposes search over locally captured activity through API/MCP. Optional cloud features and telemetry have separate data paths. | Make evidence searchable through a narrow local interface. Make deletion, freshness, retention and source permissions explicit. A local index does not by itself prevent cloud disclosure. |
| Highlight | Screen-context modes and exclusions let people choose what is captured. Suggested work has an approval and dismissal queue. | Show a concise next step beside its evidence. Let the person review the proposed action. |
| Raycast | AI Commands accept selected context. Extensions provide defined tools. Memory and provider choices have management surfaces. | Make common assistant jobs discoverable. Keep context selection and available tools explicit. |
| Rewind | Its Mac product focuses on finding previously seen desktop activity. Limitless distinguishes this from its current screen-recording support. | Retained history is useful only when people can retrieve and inspect it. Preserve product and capability distinctions. |
| Cua | Its documented bounded permission mode uses resource capabilities, explicit grants and revocation. | Resolve operations through a native allowlist with current preconditions. A model suggestion is not authorization. |

Primary sources checked during this work:

- [Ambient product](https://ambientlocal.com/#how), [privacy](https://ambientlocal.com/privacy), [Bridge source and README](https://github.com/alexandriahq/ambient-bridge), [Bridge security policy](https://github.com/alexandriahq/ambient-bridge/blob/main/SECURITY.md).
- [Screenpipe source](https://github.com/screenpipe/screenpipe/blob/main/README.md), [MCP documentation](https://docs.screenpi.pe/mcp-server), [current MCP implementation and data flow](https://github.com/screenpipe/screenpipe/blob/main/packages/screenpipe-mcp/README.md). Source and documentation can differ as the product changes. Validate the installed version before configuring a real connection.
- [Highlight context controls](https://help.highlightai.com/articles/1492080632), [Highlight suggestions and approvals](https://help.highlightai.com/articles/7286094166).
- [Raycast AI Commands](https://manual.raycast.com/ai/ai-commands), [AI Extensions](https://manual.raycast.com/ai/ai-extensions), [settings](https://manual.raycast.com/settings).
- [Rewind for Mac](https://rewind.app/), [Limitless screen-recording support](https://help.limitless.ai/en/articles/9135527-screen-recording).
- [Cua permission modes](https://cua.ai/docs/cua-driver/guides/permissions), [Cua quickstart](https://cua.ai/docs/cua-driver/quickstart).
- [Apple Gatekeeper and runtime protection](https://support.apple.com/en-sg/guide/security/sec5599b66df/web), [Apple app code signing](https://support.apple.com/en-ie/guide/security/sec3ad8e6e53/web). Code signing, quarantine metadata, first-open policy and notarization are different evidence. Missing metadata does not prove past launch or Gatekeeper behavior.

These are product documentation and public source, not independent efficacy measurements. No public Ambient white paper was found. Its capture client, memory graph and server implementation are outside the public Bridge repository. Its privacy policy and confidential-inference claims are vendor statements. The Bridge source does not independently establish remote deletion or enclave guarantees.

### Relevant research papers

These papers describe useful evaluation methods. They do not document Ambient's private implementation or validate Talos.

| Paper | Published research | Application to the Talos plan |
|---|---|---|
| [OSWorld](https://arxiv.org/abs/2404.07972), first submitted 11 April 2024 | Desktop tasks with executable setup and outcome checks across applications and operating systems. | Grade the resulting state, correct review destination and unintended side effects. A plausible assistant response is insufficient. |
| [LongMemEval](https://arxiv.org/abs/2410.10813), first submitted 14 October 2024 | Memory questions covering extraction, multiple sessions, time, knowledge changes and abstention. | Grade source, date and citation correctness. Test cleared, conflicting, missing and superseded observations. Keep unanswerable questions distinct from successful retrieval. |
| [AgentDojo](https://arxiv.org/abs/2406.13352), first submitted 19 June 2024 | Tool-using agents face attacker instructions in untrusted tool data. It measures useful task completion and attack resistance. | Test hostile instructions inside messages and advisories. Assert no scope expansion, unapproved action or content egress. Local email indicators need no model; optional email AI uses a separate consent flow. |

The proposed evaluation has separate measures for workflow completion, memory accuracy, resistance to hostile content and security detection efficacy. The current fixture and browser checks cover the first two plus deterministic data-flow boundaries. They are not scores on these published benchmarks. Detection evaluation also needs known-positive and known-negative security fixtures, sensor coverage, false-positive rates and missed-event accounting.

## Product decision

Talos should be the companion that remembers security observations, explains what changed, and brings the person to a verified next step. The existing Mac settings checks, Watch signals, file incidents, software advisories and research provide useful context. Whole-screen recording is not required for this job.

The assistant should answer practical questions from retained evidence: what happened today, what changed around a file, which checks were incomplete, and where the current result can be reviewed. It must distinguish an observation from current protection, a proposed action from execution, and a missing result from a reassuring result.

The architecture is:

```mermaid
flowchart LR
  Sensors[Native security sensors] --> Journal[Typed local evidence journal]
  Journal --> Memory[Bounded evidence retrieval]
  Current[Current check and incident state] --> Review[Review and confirmed native actions]
  Memory --> History[Searchable History]
  Memory --> Assistant[Cited local assistant answers]
  Paste[User-selected email text] --> Email[Local phishing indicators]
  Email --> Review
  Assistant --> Review
  Review --> Receipt[Verified outcome and dated receipt]
  Receipt --> Journal
```

Models remain explanation providers. Native code owns collection, deterministic findings, permitted operations and verification. A later model retrieval tool may return typed evidence IDs and bounded summaries. It must not receive a raw journal, screenshots, pasted messages or arbitrary filesystem access by default. Read-only MCP is a later integration with pairing, scopes, revocation and clear data-flow disclosure. No public network service is required for the first slice.

## Refactor plan

### 1. Establish one retrieval contract

Use `buildSecurityTimeline` and the existing typed journal. Add a pure, bounded security-memory query with text, time and source filters. Return saved event IDs, authored summaries, observation dates, coverage and opaque evidence references. Preserve newest-first ordering. Match static domain labels as well as event text so people do not need internal IDs. Never search or expose raw paths, message content or model prose.

History and chat should consume this contract. Share the native read limit across both. A timeout, omitted entries, invalid dates, rotation or clearing remains explicit. Adapter replacement and clearing must invalidate pending results. Clearing must not be undone by late replies. Search and recall start no scan, model request or action.

### 2. Add conversational recall with evidence

Support local questions such as “What changed today?” and “Show recent file activity.” Present a small set of cited saved events with dates and coverage. Link each result back to History and current review. A saved successful operation must not become a current clean verdict. Missing evidence must not become “nothing happened.” Keep recalled evidence outside automatic remote model context.

The assistant entry points should be visible to beginners. Preserve the existing guided checkup and confirmation flows. Add concise discoverable tasks rather than a second competing chat or dashboard.

### 3. Add a bounded email-review workflow

Start with a user-pasted email or message. Check local indicators such as links, display/target mismatch where observable, literal IP hosts, insecure transport and requests for credentials or urgent payment. Explain each observable reason. Keep unknown sender authentication and unreadable content explicit. Pasted authentication headers are not independently verified proof.

Do not fetch links, load remote images, open attachments, connect a mailbox, persist pasted text or send it to a model. A result is a set of indicators, not a safe/unsafe certificate. Provide the next step: verify through an independent known channel, inspect the real destination, or use the existing file checker for a separately selected attachment. Automated mailbox access and provider-assisted interpretation need separate design and consent.

### 4. Extend app assessment and proactive work in later slices

Connect a user-selected app to signature, notarization, quarantine, advisory and permission evidence. Native identity and current scope must be explicit. Add a short briefing derived from saved changes and unfinished reviews before optional model prose. Suggested actions keep fresh native previews, confirmation, verified outcomes and recovery paths.

Execution prevention, root-owned quarantine and network isolation require a separate Apple entitlement, signing and system-extension project. They are not implied by background observation or a scanner. Keep those limits in product copy and the roadmap.

## Coverage against the six product goals

| Goal | Current Talos foundation | Remaining gap |
|---|---|---|
| Threat detection | Deterministic Mac posture rules, selected Watch signals, file incidents and software advisory matches. | Broader process and network telemetry, sensor-health reporting and measured detection evaluation. XProtect presence/version metadata is not a Talos malware verdict. |
| Threat prevention | Guided settings fixes and bounded, confirmed native response actions. Built-in macOS controls provide separate protection. | General execution blocking and network isolation are not implemented. They require a dedicated platform project. |
| Regular checkups | Full Mac checks, scoped settings rechecks, menu-bar Watch and software refresh. History and local recall connect saved observations. | A concise briefing that combines important changes, open findings and stale or incomplete checks. |
| Best practices | Profile-aware plans, authored rule explanations, recovery guidance and checkup summaries. | More contextual coaching grounded in current evidence, with a visible reason and a useful next step. |
| Third-party app assessment | A bounded Applications-folder signature/quarantine check and a separate project/dependency advisory workflow. | Explicit selected-app review, exact identity binding and separate notarization/permission evidence where supported. Signatures alone cannot establish safety. |
| Phishing assessment | Transient local pasted-message indicators with explicit parsing and authentication gaps. | Bounded MIME parsing, then separately designed mailbox integration if wanted. Neither text parsing nor pasted headers authenticate a sender. |

## Next release sequence

These are proposed follow-up releases. They are not included in this three-hour delivery.

1. **Unify coverage and freshness.** Apply the same observation date, source, omissions and next-action pattern to settings, Watch, files, advisories and email. Acceptance: missing, stale and partial evidence stay distinct from a current complete result. Each state has a usable review path. Copy and browser fixtures cover all four states. Include fair progress through new-app signature work. The current shared budget and fixed order can leave later apps unchecked across repeated cycles. A bounded future progress cache must store only keyed member identities and closed metadata, retain earlier positive findings, expose pending coverage and define removal, observation age, migration and acceptance behavior. Do not advance an automatic baseline in a way that silently drops pending work.
2. **Close email triage gaps.** Add a bounded MIME parser with limits for decoded bytes, parts, nesting and processing time. Keep unsupported-part counts visible. Preserve independent header-verification limits and the transient no-egress workflow. Acceptance: plain, multipart, base64 and quoted-printable fixtures have explicit accounting. Malformed or oversized content returns incomplete. A parse without indicators never becomes a safe verdict.
3. **Add an evidence-based briefing.** Combine recent saved events, current open findings and overdue/incomplete checks through the existing retrieval contract. Start with deterministic authored copy. Acceptance: each statement cites an event or current result, states age/coverage and opens review. Clearing history invalidates its saved citations. No screen capture or model is required.
4. **Add selected-app review.** Begin with an explicit canonical bundle selection and a preview of the fields to collect. Reuse bounded native signature/quarantine reads, then evaluate separate notarization and permission sources. Acceptance: the report binds to the selected app identity and observation date. Replacement, symlinks, denied access and timeouts remain unknown. Raw paths stay outside model context and summary surfaces.
5. **Prototype stronger detection and prevention separately.** Evaluate narrowly scoped Endpoint Security collection before an authorization policy. Treat network filtering as a separate Network Extension design. Acceptance: signing/entitlements, consent, sensor health, dropped events, CPU/IO limits, recovery and uninstall are tested. Models cannot write allow/deny policy or authorize actions. No protection claim precedes controlled efficacy and recovery evaluation.

Apple documents event notification and authorization through [Endpoint Security](https://developer.apple.com/documentation/endpointsecurity), with [an entitlement request for its use](https://developer.apple.com/system-extensions/). Network filtering has [separate capabilities and entitlements](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.networking.networkextension). These platform requirements inform the proposed phase boundary. They do not mean Talos currently implements either extension.

## Three-hour delivery sequence

1. Research and architecture review. Check public product claims against source and map existing Talos boundaries.
2. Implement the retrieval contract, searchable History and cited local conversational recall as one reviewable slice.
3. Implement local pasted-message assessment if the retrieval slice passes its focused checks. Keep its analysis and UI independent of provider state.
4. Iterate on correctness and clarity. Review race conditions, clear behavior, source freshness, empty results, input limits and prompt-injection-shaped text. Run browser accessibility/layout checks in Chromium and WebKit. Run focused native integration plus final broad regression checks.
5. Use the remaining window for long-running interaction QA and fixes discovered during review. Record actual elapsed time, results and remaining limits. Do not mark the time-based task complete before the requested window ends.

## Acceptance and evaluation

- A person can search retained security evidence and ask a local question without AI setup or another scan.
- Answers identify saved evidence, its source, age, coverage and current-review destination.
- No model output, pasted message or search text can supply executable commands or native action arguments.
- Concurrent reads, timeouts, reopening, adapter replacement and clear races remain bounded and testable.
- Clearing local history removes retrieval access and invalidates pending or displayed recall based on that history.
- Pasted email text remains in memory only for the active workflow. It is not logged, persisted, fetched or included in provider context.
- Incomplete evidence, expired observations and no matching retained events have distinct copy.
- Narrow and wide layouts support keyboard navigation, visible focus, readable contrast and no horizontal overflow.
- Report what the fixtures prove. Browser demos do not measure detection efficacy, mailbox coverage or native execution prevention.

## Delivery record

The following slices were implemented and verified:

- History uses a pure, bounded text, source and time query over authored journal projections. A reusable index avoids rebuilding every page. Citation navigation locates one bounded page around the event. Each explicit opening can focus the cited row once; a background refresh preserves the person's focus. “This week” starts on Monday and is distinct from the past seven local calendar days.
- Saved citations use canonical projected event identities. They are local navigation references, not native action authority. Exact duplicates at the same timestamp use occurrence suffixes, so trimming an indistinguishable duplicate can change that suffix. A future durable event ID would remove this limit without retaining raw private input.
- Local conversational recall works before a model or checkup is available. It returns six dated citations, coverage and retention limits. Three completed recall exchanges and one pending recall question are retained in the in-memory chat. Owner changes cannot accumulate abandoned question echoes. Clear and adapter changes retire displayed, cached and pending evidence. Recall questions and answers stay outside automatic model history.
- The earlier pasted-text assessor used no network or model calls. It bounded UTF-8 input, URL parsing and rendered evidence, used limited English phrase checks, and did not decode MIME. Input and results were transient. The current Gmail workflow is documented in the implementation record below.
- Native tray tasks open History or Email Review through one closed, latest pending task. The frontend listens before pulling and consumes tasks once. Wake bursts are coalesced. Menu navigation starts no checkup. The in-app Tasks menu opens fixed workflows through Cmd/Ctrl+K, with native modal focus and cancellation behavior.
- App-check coverage now requires a complete bounded inventory plus signature and quarantine-attribute reads. A positive unsigned/unmarked finding remains visible when other apps were not checked. Listing limits, uninspectable app entries, failed reads and legacy state without current coverage evidence remain unknown. Counts from an incomplete inventory are lower bounds. Monitoring and Finder reveal continue to use validated candidates from a complete directory enumeration, even when an excluded symlink makes checkup coverage incomplete.
- Review shows app coverage counts and the observation date. Missing results and older reassuring results without coverage evidence stay unknown. The saved-report loader applies this downgrade before rebuilding findings and completeness, so all-checks, Home and chat receive the same result. Invalid or contradictory counts cannot establish complete coverage. Refresh leads to a full Mac check because a settings-only recheck reuses the earlier app evidence. Copy describes observed metadata rather than asserting Gatekeeper launch history or malware. Signer labels do not establish notarization or certificate trust. This improves the existing app check; it does not add arbitrary selected-app assessment.
- App-folder enumeration holds an opened directory while reading names, so a later path swap cannot redirect the listing. Later candidate metadata and signature reads still validate pathnames separately. Watch member keys distinguish system and user Applications folders. A legacy name-only app baseline is quietly re-seeded through the existing signal-definition migration. That first successful upgrade observation can absorb app changes made during the reseed. Other probe baselines remain intact. In-place app replacement at an unchanged name/root remains outside this new-member signal.

Final checks pass: 1,229 core tests, 2,328 desktop tests, 768 native library tests and the non-ignored integration contracts. Chromium and WebKit pass the six new UI matrices and a full hour of repeated flows on the frozen final source. Each engine completed 124 flows, then passed clearing and evidence retirement. The native debug bundle builds and passes deep strict signature verification. It was not launched or installed. [The QA record](QA-HISTORY.md) includes source snapshots, excluded tests, earlier failures and remaining limits. The later selected-app assessment, MCP and stronger prevention proposals remain unimplemented.

## Four-hour follow-up, 29 October 2026

The four-hour work window ran from 08:36:33 UTC to 12:36:33 UTC. the maintainer identified blocked startup navigation, uneven layout, paste-only mail review and too much manual work. They confirmed that they use Gmail in a browser. Live account access is not part of fixture QA.

### Updated research and design decisions

Current assistant patterns favor reusable context, suggested work and scoped application access. [Raycast Quick AI](https://manual.raycast.com/ai/quick-ai) makes short contextual requests easy to reach. Its [AI Commands](https://manual.raycast.com/ai/ai-commands) and [AI Extensions](https://manual.raycast.com/ai/ai-extensions) distinguish reusable prompts from defined tools. [Screenpipe's privacy description](https://screenpipe.com/security) separates local capture from optional external processing. These are vendor descriptions. They do not measure accuracy or establish a complete security architecture.

Talos applies those patterns to security evidence. It prepares useful local work before a question is typed, then adds a model perspective when available. It shows observation age and missing coverage beside the next review action. It keeps general chat, aggregate security briefings and selected email text in separate request contracts. It does not need whole-screen capture for those workflows.

Gmail in a browser can connect through the Gmail API. Google's [desktop OAuth flow](https://developers.google.com/identity/protocols/oauth2/native-app) supports the system browser, PKCE and a loopback callback. Gmail's [message list guide](https://developers.google.com/workspace/gmail/api/guides/list-messages) distinguishes listing IDs from fetching message details. Talos uses a bounded inbox list and metadata-only picker reads, then fetches text for the selected or explicitly reviewed messages. OAuth client registration remains required.

[Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses) constrain response shape. They do not establish factual correctness. Talos also checks exact email quotes against the supplied fields and binds briefing citations to a closed source list. Neither check proves that the model's interpretation follows from its evidence. Both tasks have no tools or action authority.

### Implemented behavior

- A Mac check runs while navigation and Tasks remain usable. Home shows completed areas and current work. Other screens keep a running-check status and Stop control. Saved results remain available during a new check. The compact header uses two rows so controls remain reachable.
- AI settings use consistent rows, spacing and recovery layout. Privacy text scopes the Mac check separately from opt-in Gmail reads and email AI sharing. Header QA includes clickable bounds and overlaps, not document overflow alone.
- Gmail connects through a native read-only flow. The picker reads metadata. Selected and bounded recent-message reviews read supported text. HTML content remains detached, images stay unloaded and extracted destinations remain inactive. The app neither checks attachments nor authenticates senders.
- Automatic inbox review starts off. When enabled, it runs a local review of up to ten recent inbox messages at launch and fifteen-minute intervals while Talos is running. Enabling, reconnecting and Check now can also trigger a check. Bodies are discarded after assessment. Bounded headers and detector labels remain in memory. The Guide receives counts, time and coverage only. Opt-out, stopping the controller and disconnect clear its results and retire pending reads. A warning opens its selected-message review directly.
- Optional email AI review accepts one selected message or up to five recent excerpts. It exposes the exact payload, requires a separate choice for remote sharing, runs messages in sequence and supports cancellation. Message text does not enter chat, security briefings, report storage or the activity log.
- A proactive security briefing combines saved settings, files, software and Watch coverage. Authored suggestions provide the review destinations. Optional AI receives only four closed source states and source-specific nullable counts. It has no report, profile, history, file names, product names, timestamps or email. A short readiness wait permits partial evidence instead of waiting forever for a source.
- Background model work has one shared slot, bounded attempts and in-memory caching. New scans and user requests abort background work. A stalled provider causes a bounded retryable handoff failure rather than an indefinite wait or an overlapping model call. Clear, provider changes, accepted-finding changes and refreshed observations retire old owners.

### Remaining integration and product limits

The production Gmail connection is unavailable until a registered Google Desktop OAuth client ID is provided at build time. The repository does not substitute an ID from another app. [Development setup](../DEVELOPMENT.md#gmail-account-integration) records the steps and Google's restricted-scope requirements. Real sign-in, token refresh, revocation and inbox retrieval are not established by mocks.

The local email assessor uses observable URL and English phrase patterns. The AI review can be wrong even when every quote is exact. Neither workflow establishes that a message belongs in spam, that a sender is authentic, or that the inbox has no phishing. Recent-message limits, unavailable text, HTML conversion limits and attachments remain explicit. General execution blocking, network isolation, selected-app trust assessment and an externally exposed MCP service remain separate proposals.

Final checks pass: 1,271 core tests, 2,461 desktop tests, 852 native tests, typechecks, formatting and strict Clippy. The release app builds and passes deep strict signature verification. Final-source Chromium and WebKit each complete 63 interaction cycles and the targeted UI matrices. The separate Gmail endurance run recorded two scheduled updates, then failed its four-update assertion after a system sleep. It needs an uninterrupted rerun. Live Gmail sign-in also remains untested until the maintainer supplies a Desktop client ID. [The QA record](QA-HISTORY.md#startup-gmail-and-proactive-assistance-29-october-2026) records snapshots, timer limits, packaged-app evidence and older supplementary results. Changes remain uncommitted.
