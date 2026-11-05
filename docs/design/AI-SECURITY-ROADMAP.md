# Talos AI security roadmap

> Design reference. This document includes feature contracts and dated implementation notes. Use the [current guides](../README.md) for setup and supported behavior.

Status: product direction and proposed phases, 2026-10-25

## Product direction

Talos should become a personal security control plane for macOS. It should continuously explain what changed on this Mac, detect suspicious files and behaviour, and guide the maintainer through safe prevention and recovery. A local or cloud model can help interpret evidence and explain choices. Native, deterministic code owns collection, verdict state, permissions and actions.

The core promise should be: **Talos watches your Mac, explains the evidence, and helps you contain threats with your approval.** Do not promise complete protection or autonomous cleanup. The current scanner and monitoring cannot prevent every execution, and no AI verdict establishes that a Mac is clean.

The design decision to preserve is the boundary already described in `docs/design/SECURITY-DETAILS.md`: code collects and judges; models receive bounded, derived context; actions come from a fixed native catalogue; the maintainer confirms impactful changes. Build stronger prevention under that architecture. Do not turn a chat model into an endpoint agent with shell access.

## Current capabilities

This inventory reflects repository documentation and source structure on 2026-10-25. The limits below are documented design limits, not an independent efficacy audit.

| Capability | Code and current behavior | Exact limits and gaps |
|---|---|---|
| Posture check-up | `packages/core/src/rules/macos/` and `apps/desktop/src-tauri/src/collect/macos/` collect and score 36 macOS rules. Fixes are catalogued and run at user level after confirmation. | No administrator command. Some changes require System Settings or manual steps. Rule coverage depends on permissions and available macOS signals. |
| Menu bar watch | `apps/desktop/src-tauri/src/watch/{probes,cycle,baseline,rate}.rs` runs 27 probes for 67 signals, compares a private baseline, applies deterministic floor/ceiling and hysteresis rules, then correlates events. The default interval is hourly, with 15-minute and 4-hour options. It runs while the Mac is awake, plus on wake when overdue. The watch model route has a 24-call daily cap and the model may request at most 3 probe rereads. One item requires a stand-alone, disowned gated, or cross-listing paired signal within 24 hours to reach the highest response. | Three probes are Rust-only. Signature checking shares a cap of 10 code-sign runs per cycle. Library app discovery uses Spotlight during a full check, not the cheap sweep. Permissions, OS version, denied access and unsupported data create visible coverage gaps. A model explains and selects bounded rereads, but code rates and decides. |
| Software advisories | `apps/desktop/src-tauri/src/advisories/{inventory,sources,version}.rs` checks supported local software metadata against bounded public sources. Inventory reads metadata without running package managers or project scripts. | Supports selected Homebrew, Python, npm and app metadata. Product names and versions do not prove reachability or exploitation. At most 60 inventory names rotate per background research run. Unknown or unreadable installs remain gaps. |
| Software updates | `apps/desktop/src-tauri/src/advisories/updates.rs` reviews and installs supported Node.js and PHP Homebrew formula updates. Automatic approval is separate, opt-in, limited to selected formula and major version, expires after 30 days and attempts at most once per day. | No update for pins, project runtimes, version-manager installs or malicious-release findings. Homebrew can run its own package scripts. A fresh scan is required to assess the result. |
| Threat research | `apps/desktop/src-tauri/src/advisories/research.rs` is default-off and uses connected ChatGPT web search or verified Claude Code web-only tools. Source provenance is checked against actual tool results; research cannot create a confirmed local compromise verdict. | Background attempt at most every 6 hours while Talos is open. Maximum 12 turns and 180 seconds. Up to 60 product names rotate. Product names may leave the Mac; versions, paths and raw inventory do not. Source authority and every factual claim are not independently proven. |
| File detection | `apps/desktop/src-tauri/src/protection/{engine,scan,files}.rs` calls separately installed ClamAV from fixed locations, validates official database headers and age, pins a timestamp floor, and stores native incidents. | Database age must be 7 days or less; rollback or stale data blocks scans. Per file: 32 MiB. Batch: 256 MiB and 500 files. Incident history: 1,000. Clipped, changed, unreadable, encrypted or unsupported files remain unscanned. The child has resource limits, no OS sandbox or hard memory cap. Efficacy is not benchmarked. |
| Downloads monitoring | `apps/desktop/src-tauri/src/protection/monitor.rs` optionally watches Downloads or a selected subfolder through FSEvents while the licensed watch runs. It batches changes and reconciles periodically. | Opt-in. At most 32 changed paths per wake, two-second throttle, initial and ten-minute reconciliation, one queued wake. Overflow or partial scans set a coverage gap. This observes changes after they happen and cannot block execution. |
| Incident response | `apps/desktop/src-tauri/src/protection/{actions,process}.rs` offers incident-ID-bound, confirmed move/restore and same-account native process previews/stops. Process plans expire after 60 seconds. | Same-account holding does not prevent same-account malware from restoring/accessing the file. Process response does not cover scripts, protected processes or other accounts, and cannot prove no restart or persistence. No verified network isolation, root-owned quarantine or execution blocking. |
| AI providers | `apps/desktop/src-tauri/src/ai/`, `apps/desktop/src/adapters/` and `docs/design/DESIGN-AI.md` describe Apple on-device Foundation Models, ChatGPT sign-in, Claude Code, plus developer-only Claude API key and local Ollama. A separate embedded llama.cpp sidecar offers pinned Qwen3.5 2B and 4B. | Embedded Qwen models remain experimental. Setup is explicit, 8K context, at most 600 generated tokens, one request at a time and four CPU threads. Download and selection are separate; no automatic cloud fallback. The dedicated Foundation Models engine also accepts at most 3,000 instruction chars, 8,000 prompt chars and 600 output tokens, with a 90-second request bound. No 8/16 GB total-system memory or battery qualification is documented. |
| Journal and privacy | `apps/desktop/src-tauri/src/journal.rs` and `packages/core/src/journal/` keep a private, typed local activity journal and derive a small scope for remote explanations. Current posture prompts carry rule IDs and safe enums, never paths, process names or raw text. | Journal cap 2,000 lines or 1 MiB, retaining up to 1,500 lines or 768 KiB. A remote model scope is at most 3,000 characters and omits timestamps and signal IDs. Cloud answers disclose the submitted context to that provider. AI output remains unverified narrative. |

The product already has a strong foundation for the hybrid-assistant idea. The priority gaps are representative quality measurement, complete and fast event coverage, supported prevention, verified containment, and explicit per-task local/cloud routing.

## AI security trends

Current AI security products combine model analysis with evidence checks and bounded actions. Anthropic's announced [Claude Code Security](https://www.anthropic.com/news/claude-code-security), for example, scans code, verifies findings in stages, and presents suggested patches for human review. It addresses software vulnerabilities. Its review process offers a useful pattern for Talos's endpoint investigations.

Two Bay Area products offer closer operational patterns. Exaforce, which lists its headquarters as San Jose, describes a unified security data layer and distinct agents for detection, triage, investigation and response, alongside a product for AI and agent visibility. Pangea's AI Guard documents reusable checks at the agent plan, tool input and tool output boundaries, with configurable detect, block and redact actions. These are enterprise systems with access to integrated telemetry or instrumented AI traffic. Their product claims are vendor claims. For Talos, the transferable ideas are a durable evidence timeline, focused analysis tasks and policy checks at each action boundary. Talos should build those over data already collected on one Mac. It cannot claim visibility into every agent's prompts or private context. [Exaforce's company information](https://www.exaforce.com/ai-info), [Pangea's announcement from San Francisco](https://pangea.cloud/blog/pangea-unveils-suite-of-ai-security-guardrails-and-jailbreak-competition), [Pangea AI Guard recipes](https://pangea.cloud/docs/ai-guard/recipes).

Apple exposes on-device models and server models through the [Foundation Models framework](https://developer.apple.com/foundation-models-framework/), with guided structured output and configurable model profiles. Apple's [Private Cloud Compute design](https://security.apple.com/documentation/private-cloud-compute/) is useful inspiration for a privacy-preserving cloud boundary. Talos must verify availability and commercial eligibility for any third-party integration. It should not imply that it can call Private Cloud Compute directly without an Apple-supported API and entitlement. Local/cloud routing does not remove the need for an explicit data policy, measured quality, model availability handling, or native validation. Talos already has embedded local models and connected providers, so it should compare these routes with a fixed evaluation set instead of assuming any one provider is best.

Agent security is becoming a first-class problem. [NIST's 2026 CAISI request for information](https://www.nist.gov/news-events/news/2026/01/caisi-issues-request-information-about-securing-ai-agent-systems) calls out indirect prompt injection, compromised models, specification gaming, access constraints and evaluation. [OWASP](https://genai.owasp.org/llmrisk/llm01-prompt-injection/) explains why prompt injection cannot be completely removed by prompt wording: untrusted content and instructions enter the same model context. [OpenAI's published agent design](https://openai.com/index/designing-agents-to-resist-prompt-injection/) describes limiting impact through source-sink analysis, restrictions on external data transfer, sandboxing and confirmation. These point to the same Talos rule: treat every model output as untrusted, even when inference happens locally.

For macOS prevention, [Apple Endpoint Security](https://developer.apple.com/documentation/endpointsecurity) can monitor events and authorize pending events, but requires Apple's Endpoint Security entitlement and a system extension. [Network content filtering](https://developer.apple.com/documentation/technotes/tn3134-network-extension-provider-deployment) also requires a system extension on macOS. These projects need entitlement approval, signing, installation and recovery testing before an always-on prevention claim.

## Proposed architecture

Keep three authorities separate:

1. **Sensors and verdicts.** Native collectors, scanner engines, signed rule data and platform extensions collect evidence. Deterministic policy owns confidence, coverage, incident state and urgent response. Models do not create or suppress a confirmed native verdict.
2. **Assistant.** A proposed provider router chooses among a local model, a cloud model, or no model based on the task, measured capability, stored privacy choice, connectivity and device budget. It receives only the minimum typed evidence needed. It returns a schema-checked explanation, questions, or references to known actions. Today, Talos uses one selected provider at a time. Local/cloud task routing is proposed work.
3. **Action broker.** Rust resolves action IDs against current native evidence, validates preconditions, previews effects and records outcomes. The person confirms high-impact actions. Endpoint Security or Network Extension code enforces only narrowly specified policies that the person enabled in advance. The model never supplies a path, command, entitlement, exception, or policy change.

Local and cloud are deployment choices, not levels of trust. Use a local model for short private explanations or classification when it meets an evaluation threshold and the Mac has resources. Offer cloud reasoning only for tasks where it has measured value and the maintainer has enabled that route. Put the chosen route and data controls in Settings and provider details. Preserve the maintainer decision to explain provider use once during connection, and complete that connection flow if it is still pending. Show one concise message when an answer changes route. Do not add a repeated badge or disclaimer to every answer, in line with the current owner decision in `docs/design/DESIGN-AI-PRESENCE.md` and `docs/design/SECURITY-DETAILS.md`.

Fresh internet research is a separate cloud-only task because it needs live sources and provenance. Talos already has a default-off remote research module with source checks and cached reports. Keep research consent separate from explanation routing. Show the last successful report's source dates, retrieval time and coverage when offline, preserving its age rather than implying it is current. A local model may summarize that cache, but must not present model memory as current threat intelligence. Do not assume any provider plan or entitlement grants a feature. Check the route's actual tool support at runtime and explain when fresh research is unavailable.

On a provider change, build a new request from the minimum current evidence. Do not carry the prior chat transcript or local journal scope into the new provider. Reuse only typed, user-approved incident fields. Keep any existing journal-derived remote scope behind separate explicit consent, and omit it on provider changes. Never retry a failed or partially delivered request on a different provider automatically. If the maintainer chooses another provider, show the data category and build a fresh request under that provider's stored consent. Detection and containment must continue with every model disconnected.

Use a policy matrix rather than an automatic model router with open-ended discretion:

| Task | Preferred route | Data sent | Authority |
|---|---|---|---|
| Event scoring, file verdict, coverage state | Deterministic local code and signed local rules | None | May raise an incident or enforce a user-enabled, narrowly defined prevention rule. |
| Explain a known finding, summarize status | Local model when evaluated and available | Bounded, typed evidence | Explanation only. No severity reduction or action. |
| Correlate complex evidence | Cloud only when enabled and the person sees the data category | Minimum redacted evidence, with confirmation for sensitive classes | Advisory only, with source provenance. |
| Fetch current threat research | Existing default-off cloud research module with live search tools | Selected product names, no versions or paths | Research advisory only. Cache retrieval time, source dates and coverage for offline review. |
| Stop, isolate, quarantine, restore, allow, or change a setting | Native action broker | No model-generated arguments | Explicit approval, except a separately configured deterministic policy for a narrowly scoped automatic response. |

Treat content from websites, files, terminal output, advisory feeds and model responses as untrusted data. Keep it out of system instructions where feasible, label provenance in the structured input, and test indirect prompt injection. Do not rely on a prompt telling the model to ignore hostile content. Enforce least privilege in code, block model-directed network egress, validate every output, and require confirmation for high-consequence actions. Local inference helps keep data on device, but does not stop malicious content from influencing the model.

## Phased roadmap

The phases are small delivery slices with explicit gates. A sprint is assumed to be two weeks. The Endpoint Security and Network Extension work is an exploration followed by a platform project, since entitlement and signing timelines are outside the app team's control.

### Sprint 1 Establish a trustworthy baseline

**Use current code:** `apps/desktop/src-tauri/src/protection/`, `ai/`, `watch/`, `advisories/`, `docs/design/SECURITY-DETAILS.md`, and `docs/design/DESIGN-LOCAL-PROTECTION.md`.

Create a versioned evaluation corpus for the actual product jobs: posture summaries, file finding explanations, software advisory triage, false positive handling, incident questions, indirect prompt injection, and attempts to induce data disclosure or unauthorized action. Run the same cases against the pinned local models and each supported remote route. Label detector truth separately from explanation quality. Record scanner coverage, unavailable inputs and action outcomes in test fixtures.

Keep the current local models explicitly experimental until they pass a task-specific quality and hardware gate. Measure cold start, peak app plus scanner memory, response latency, cancellation, battery impact, malformed output, refusal and answer accuracy on supported 8 GB, 16 GB and larger Macs. Do not use six synthetic prompts as a quality claim.

**Gate and measures:** report per-task accuracy and false reassurance rate; schema acceptance; prompt-injection success rate against an adversarial corpus; P50/P95 response time; peak resident memory while scanning; and zero model-caused native state transitions in the evaluation harness. Publish the support envelope by device class and model route.

**Tradeoff:** evaluation delays a default-local-model claim, but avoids presenting a small model's fluent mistake as security evidence.

### Sprint 2 Make the assistant legible and private

**Use current code:** provider choices and model adapters in `apps/desktop/src/adapters/` and `apps/desktop/src-tauri/src/ai/`; the disclosure and connection designs in `docs/design/DESIGN-AI.md` and `docs/design/DESIGN-AI-PRESENCE.md`.

Add the route and data controls to Settings and provider details. Implement the one-time connection disclosure if it is still pending. When a task's route changes, show one brief message with the new route. Do not label every answer with an AI badge or repeat a disclaimer in each response. Before enabling a cloud-only task, explain its data category and obtain stored consent. Keep local inference offline by default after model setup. Record provider, model identifier and prompt/schema version in the local journal, but do not retain raw private evidence for analytics. Record no automatic cross-provider fallback because none is allowed.

Have the assistant summarize a native incident record and ask clarifying questions. Responses must include linked evidence IDs and distinguish observed facts, inference and unknown coverage. Model output cannot alter verdict, close findings or name arbitrary native actions.

**Gate and measures:** exercise every provider switch and offline transition in a route matrix; verify that each request uses only the selected provider, stored consent and minimal evidence; verify that a switch never carries old transcript or journal text; fail the turn after any partial response and do not retry elsewhere; keep claim-to-evidence references in the response schema. The settings, first-connection and route-change surfaces disclose the provider without adding a persistent badge to each answer.

**Tradeoff:** a small number of extra choices and slower answers in some cases buy clear user control and avoid surprising disclosure.

### Sprints 3 to 4 Improve detection speed and coverage

**Use current code:** `apps/desktop/src-tauri/src/protection/` and the scan/monitor limits in `docs/design/DESIGN-LOCAL-PROTECTION.md`.

Improve scan coverage, database freshness visibility, event queue recovery and resource isolation before adding autonomous response. Keep scheduled reconciliation because file-system events can be dropped. Surface whether a location was checked, skipped, unreadable, stale or outside the selected scope. Compare ClamAV with a maintained signature or pattern engine only through a measured corpus and signed, rollback-resistant rule update design. Keep each engine's source, update date and confidence visible.

Create a narrow native scanner service with a hard resource envelope, clear cancellation and robust handling of archives, links, changed files and malformed data. A finding should persist with a stable object identity, content hash, engine and rule versions, first/last observation, evidence and action history. A clean result must say which scope was scanned and when.

**Gate and measures:** inject a queue overflow and verify a full reconciliation is scheduled; verify incomplete scans never return a clean status; report P50/P95 event-to-scan-start and event-to-verdict by file size and device class; compare scanner memory and CPU with declared product limits; measure precision and recall on a licensed, representative benign/malicious corpus. Set performance claims from those results. EICAR plumbing tests alone do not support malware efficacy claims.

**Tradeoff:** broader coverage costs battery, memory and access prompts. Let the maintainer choose scope and show coverage gaps instead of hiding those costs behind a single green badge.

### Sprints 5 to 6 Prove the prevention path

**Use current code:** native incident and confirmation flows; `docs/design/DESIGN-LOCAL-PROTECTION.md` containment design; signed packaging and distribution work.

Start with an entitlement and distribution spike. Confirm Apple's approval path, signing setup, installation lifecycle and support requirements. Do not commit to a shipped prevention date until that gate clears. Then validate the signed Endpoint Security system extension lifecycle on supported Macs. Prototype one high-confidence control, such as blocking execution from a narrowly defined risky source, with a safe failure mode and local recovery path. Do not put LLM inference in an authorization deadline. The extension should apply a deterministic policy compiled or delivered by Talos and enabled by the maintainer.

In parallel, prototype Network Extension host isolation only after proving the consumer Mac deployment path. Make isolation explicit, bidirectional and visible. Preserve a local control to release it if the app UI or network is unavailable. Build stronger quarantine storage and helper privileges only when the threat model demonstrates that same-account holding is insufficient. Keep deletion out of automatic response.

Represent response as pending, partial, verified or failed. Verify process identity, stop state, persistence changes, file identity and network state independently. A successful API call is not proof that the threat is contained. Recovery stays explicit and auditable.

**Gate and measures:** demonstrate installation, upgrade, uninstall, reboot, app crash and extension crash on each supported OS; quantify missed and false blocks on a representative corpus; no deadlock or deadline miss under load; 100% of action plans have a local recovery route; every action outcome is independently rechecked; measure time from native verdict to verified response. Keep automatic response off until false-positive and rollback criteria are approved and met.

**Tradeoff:** system extensions increase review burden, failure modes and platform dependency. Their access enables meaningful prevention that a user-level watcher cannot provide.

### Sprints 7 to 8 Join watch chat and response

**Use current code:** chat, watch context, provider adapters, incident persistence and the proposed action broker.

Unify the watch and chat around a local incident timeline. The assistant should explain what changed, compare evidence over time, describe uncertainty, ask the maintainer a focused question and prepare a fixed native response plan. It can recommend prevention settings based on observed usage, but the person selects and enables them. Offer simple profiles such as quiet monitoring, travel, and sensitive work only when each maps to documented deterministic rules and has an easy preview/reset.

The proposed router should use task type, measured model capability, stored privacy preference, model readiness, network state and resource pressure. Do not route on a provider entitlement or availability assumption. Keep the current route in Settings and provider details, with one message when a task changes route. A network change must never result in a cloud call unless the maintainer enabled that route. Add a local-only mode that remains functional if all cloud services are unavailable.

**Gate and measures:** with AI disabled and with the network disconnected, run the same detection and action scenarios and confirm identical native outcomes; reject any action proposal without a catalogue entry and fresh evidence; verify cloud disclosure against stored choice and ensure provider changes send no prior transcript; compare incident comprehension and resolution time against a no-assistant baseline while tracking incorrect actions, false alarms, user reversals and containment completion. Set product claims from measured results.

**Tradeoff:** “always available” means an assistant can explain and prepare a response at any time. It does not mean an LLM runs continuously or silently changes system state.

### Later exploration Review other AI tools

As local coding agents and desktop assistants gain file, process and network access, Talos can help the maintainer understand their footprint. Start with signals macOS exposes reliably: installed app and extension identity, declared or observed permissions where APIs permit, process execution identity, and network connection metadata where supported. Show scope and blind spots. Do not claim to read another agent's private prompt, model context, memory, MCP traffic or account data. Do not inspect private conversations. the maintainer can use the inventory to review permissions and revoke access through macOS controls.

**Gate and measures:** every displayed signal has a documented source and permission requirement; test which supported AI tools and versions are detected; report false identification and coverage gaps; no private agent context is collected. Treat deeper monitoring as a separate opt-in research project.

## Five iteration review

### Cycle 1: Give each security claim a coverage receipt

**Decision:** Home and the assistant should use the same native evidence contract for file protection. A completed scan is evidence about one named scope at one time. It is not a claim that the Mac is clean. The assistant may summarize a finding or coverage gap only when it can cite the local scan or monitor record that supports it.

**Current:** `protection::ScanReport` records scope, start and finish times, status, files seen/scanned/skipped, detections, limits, engine version and ClamAV database time. `MonitorStatus` separately records enabled, running, coverage gap and a fixed error. A ClamAV database older than seven days or behind Talos's timestamp floor blocks scanning. File checks are capped at 32 MiB per file, 256 MiB and 500 files per scan. The Downloads watcher caps its pending path queue at 32, marks dropped events as a gap, runs changed-path batches, and reconciles the selected folder every ten minutes. See `apps/desktop/src-tauri/src/protection/{mod,scan,monitor,engine}.rs`.

**Built in this cycle:** an existing gap now forces full reconciliation. Events arriving during the scan keep that gap. Home exposes monitor health with a focused Settings handoff.

**Proposed:** expose a scope-specific receipt that distinguishes a changed-path batch from a completed folder reconciliation. Bind its scope, report ID, start/end time, database age, counts and fixed skip/limit reasons to the same native record. Keep monitoring health and its last completed reconciliation separate from the last manual scan, because either can replace the current `lastScan`. Preserve `unknown` or `incomplete` while a scan is stale, cancelled, limited, missing access, skipping files, or recovering from a dropped event. Home can state which folder Talos last checked, when it completed, and what remains unchecked. The assistant receives only the typed receipt and finding IDs. It cannot infer coverage outside that scope or turn an incomplete result into reassurance.

**Evidence required to ship:** verify that a stale database prevents a clean result; scan limits and skipped files keep the receipt incomplete; an FSEvents rescan request or queue overflow leaves a gap until a full reconciliation completes; a manual scan of another scope does not replace the monitor's last completed time; and app restart shows monitoring as pending until its first successful reconciliation. Review Home copy against those states. Apple requires a recursive rescan after FSEvents dropped events. ClamAV documents that its own size limits can skip files while treating them as clean, which is why Talos must retain a separate incomplete state. [Apple FSEvents dropped-event guidance](https://developer.apple.com/documentation/coreservices/kfseventstreameventflaguserd), [ClamAV scanning documentation](https://docs.clamav.net/manual/Usage/Scanning.html).

### Cycle 2: Rank software exposure from evidence

**Decision:** a product-name match is a research lead, not a security verdict. Talos should keep broad threat research separate from deterministic local exposure assessment. A local exposure finding requires a resolved software identity, an observed installed version, and a primary advisory whose affected range includes that version. Unknown version, source disagreement, unsupported ecosystem, or missing applicability data stays `unknown`. Never infer a vulnerable version or a security verdict from LLM text.

**Current:** `advisories/research_inventory.rs` collects bounded metadata names from app plists, Homebrew, Python and selected npm lockfiles; it omits versions and raw metadata from the research request. `research.rs` normalizes names and finds exact intersections, rotates up to 60 names per run, accepts at most 12 incidents, and validates public HTTPS sources against observed tool results. Research runs at most every six hours while Talos is open. A report becomes stale at 24 hours. Failed refreshes preserve the last successful report and its timestamp. This path does not prove that an advisory applies to an installed version. See `apps/desktop/src-tauri/src/advisories/{research_inventory,research,inventory,version}.rs` and `docs/design/SECURITY-DETAILS.md`.

**Built in this cycle:** inventory enumeration stays bound to the validated directory after pathname replacement. Home shows disabled, never-run, saved, stale and failed research separately. It preserves the saved report's date.

**Proposed:** create a local-only evidence join using ecosystem identity (for example, package URL or an exact ecosystem-native identifier), installed version, advisory identifier, affected-version range, fixed version if published, source and retrieval time. Keep name-only matches under “research leads.” Prioritize only confirmed version matches with a deterministic order: known exploitation in CISA KEV first, then vendor/NVD severity and affected range, then EPSS probability as a separate forecast, with observed local exposure and confidence shown as independent factors. Do not multiply CVSS by EPSS or treat EPSS as a verdict. It estimates population-level exploitation likelihood, not whether this Mac is affected; FIRST distinguishes it from a complete risk score. [FIRST EPSS FAQ](https://www.first.org/epss/faq), [CISA KEV catalog](https://www.cisa.gov/known-exploited-vulnerabilities-catalog). The NVD defines CPE applicability statements as logical expressions relating CPEs to CVEs and describes version-range matching, which supports explicit identity and range checks rather than fuzzy name matching. [NVD CPE FAQ](https://nvd.nist.gov/general/faq-sections/cpe-faqs).

Each displayed item should show its source URL and authority, advisory/CVE ID, published or updated date when available, Talos retrieval time, installed identity/version and exact matching rule. Preserve separate `last_attempt` and `last_success` times. Offline, display the age of the last successful feed and label stale evidence; never imply that cached research is current. Keep old results available with their original age after a failed refresh. Models may discover and summarize candidates, but a source-backed parser and native matcher must validate identity, version range, dates and priority before creating an exposure item. This is an inference from the current research boundary and established advisory formats.

**Evidence required to ship:** fixtures prove exact package/version matches and boundary versions for supported ecosystems; aliases, similarly named products, unknown versions, malformed ranges and contradictory sources never produce a confirmed exposure; a name-only research hit stays visibly distinct; KEV ordering is deterministic and EPSS is displayed as a dated probability without changing affected status; offline and failed-refresh states retain the last-success timestamp and visibly age it; every exposure can be opened at its primary source. Measure precision and recall against a reviewed advisory fixture set, false confirmed exposures per 100 installed components, source coverage by ecosystem, cache age shown correctly after restart, and time to find the top actionable exposure. Ship only with zero false confirmed exposures in the fixture suite and 100% of confirmed items carrying version-match evidence and a source timestamp.

### Cycle 3: Route each assistant turn under stored policy

**Decision:** route once at turn start. Talos currently uses an explicitly selected provider. Local/cloud task routing is proposed. the maintainer sets allowed routes and data scope in Settings; device readiness, model readiness, network state and measured resource headroom can rule out a route, but cannot expand consent. If no allowed route is ready, explain and stop. Never retry a failed or partially delivered turn on another provider. A provider change starts with minimal current evidence, without transcript or local history transfer. Keep threat research as its separate, explicit cloud-only route with live-source provenance.

**Current:** Apple Foundation Models reports device eligibility and model readiness, including delayed download. Talos exposes those states. The Ollama adapter now rejects cloud tags and remote model/host metadata before each request. The local server remains trusted to report truthfully. Licence activation excludes prior history, including same-millisecond turns, and stops queued local envelopes before cloud activation. Cloud failures offer a local setup handoff without changing provider. [Apple model availability guidance](https://developer.apple.com/documentation/FoundationModels/generating-content-and-performing-tasks-with-foundation-models), [Ollama API types](https://github.com/ollama/ollama/blob/main/api/types.go), [Ollama API schema](https://github.com/ollama/ollama/blob/main/docs/openapi.yaml).

**Proposed gate:** evaluate routing across provider allowed/denied, Apple unavailable/not-ready, local model missing, Ollama remote proxy, offline/online transitions and low resource headroom. Assert zero unauthorized cloud calls, zero automatic cross-provider retries, zero transcript/history transfer on switching, and deterministic local-only failure when locality cannot be verified. Re-run with prompt-injection content in evidence; untrusted text cannot grant tools, permissions or actions. Prompt injection remains possible because instructions and data share model context, so least privilege and native action checks remain required. [OWASP prompt injection guidance](https://genai.owasp.org/llmrisk/llm01-prompt-injection/). Keep provider details in Settings and show one route-change message. Do not add a badge or repeated AI disclaimer to each answer.

### Cycle 4: Report response and recovery by layer

**Current:** actions are incident-bound and confirmed. File moves use same-account holding with identity/hash checks; restore uses stored metadata. Process stop rechecks executable identity and observes a bounded set. None proves persistence removal or network isolation. There is no root-owned quarantine, execution block or verified network containment. See `protection/{actions,process}.rs` and `docs/design/SECURITY-DETAILS.md`.

**Built in this cycle:** observed partial process outcomes persist when a later check fails. Failed file actions keep their confirmation open. Successful actions focus their result. Consumed process previews require a fresh check after failure.

**Proposed:** show separate outcomes for file location and identity, process state, persistence and network. Each has its own evidence, time and pending, verified, failed or unknown status. A verified move confirms location only; same-account malware may still access the file. A stop covers only the verified process set; respawns, scripts and other accounts remain outside scope. Persistence and network stay unknown unless checked. Restore is owner-approved false-positive recovery. It verifies restoration, never malware removal. Provide a local recovery path for each action. Keep administrator rights out of this build; gate extensions and stronger quarantine on entitlement, signing and recovery tests.

**Ship gates:** test changed files, occupied destinations, interrupted moves, restore/relaunch, PID reuse, new process matches and respawn. Verify separate layer results survive partial failure and restart. Require every receipt to show verified scope and unresolved layers, and every action to have tested local recovery. No “contained” or “removed” state without independent native evidence for each required layer.

### Cycle 5: Answer Protection status from live native state

**Decision:** Protection status is deterministic and zero-model. It reports what Talos checked and what it could not check, never a global clean/protected verdict. Use local evidence to point to a next step without sending findings, paths or history to a model.

**Current:** Home's Protection status action reads saved posture, watch, file and software evidence. The authored answer preserves separate timestamps and coverage. It distinguishes test files, current advisory matches and retained evidence. Failed or timed-out reads leave independent unavailable lines. The answer needs no plan or model and enters no later model history.

**Next:** add fixed detail links and structured evidence references inside the answer. Show individual cached research source dates as well as report retrieval time. Connect layer observations to a versioned local incident timeline. Preserve prior evidence after failures. Apply the evidence-to-investigation pattern described by Bay Area builder Exaforce to one Mac, with owner-controlled actions. [Exaforce official product description](https://www.exaforce.com/ai-info).

**Ship gates:** verify zero provider requests and identical output across settings. Test stale, unavailable, partial and failed states, timestamp differences, and new findings. Every claim must map to a native field and each link to a fixed screen. Measure fixture correctness, stale-age accuracy, unsupported claims (target zero), and time to the right detail.

## Four long-tail iteration review

### Cycle 6: Make evidence age and offline limits explicit

**Decision:** offline is a reliability mode, not a freshness claim. Age evidence by source and scope. Keep local detection and actions available while inputs remain valid. Mark stale data; never silently refresh or present cached research as current.

**Current:** posture and watch use local collectors. ClamAV blocks scans with missing, rolled-back or over-seven-day signatures. Research is default-off and remote, attempted every six hours while Talos is open, stale at 24 hours; failures retain the last report and time. Home's zero-model Protection status combines saved posture, watch, file, software and research state; each read has a five-second deadline. It labels running work separately from the last saved result. Some layers lack a success time. Date EPSS scores because they update daily. [Talos research code](../../apps/desktop/src-tauri/src/advisories/research.rs), [FIRST EPSS FAQ](https://www.first.org/epss/faq).

**Proposed:** receipts carry observation time, source update when available, scope and attempt/success times. Set per-source age limits. Offline, label cache age and coverage; retain prior reports after failure. Reconnection needs stored consent.

**Ship gates:** airplane mode yields zero calls and accurate status; signatures older than seven days cannot produce a clean scan; 24-hour-old research is labeled stale and preserved after failure; reconnect without consent causes zero calls. Test clock rollback and future dates. Require zero unsupported freshness claims and zero lost reports.

### Cycle 7: Recover interrupted work without replay

**Current:** file actions persist pending state before exclusive rename and verify file identity/location. Startup reconciles interrupted moves and restores against source/holding hashes, including marking a verified interrupted restore as restored. Process stops persist incomplete and observed partial outcomes. `write_private` atomically replaces each file, but incident and quarantine records are separate. Scans persist findings only at completion, so a crash can lose in-flight evidence. Occupied destinations are refused. See `protection/{actions,process,scan,mod}.rs` and `report_store.rs`.

**Proposed:** assign a durable operation ID. After timeout or lost reply, never replay a move, restore or stop. Re-read native state and reconcile saved intent against file identity/location first. Persist interrupted scans as `incomplete` with completed scope/counts; retain the prior report. Keep action intent, mutation and verified outcome distinct. NIST CSF calls for checking restored asset integrity and confirming normal operation before recovery closure. [NIST CSF 2.0](https://tsapps.nist.gov/publication/get_pdf.cfm?pub_id=957258).

**Ship gates:** crash before/after intent, rename, signal and result writes; restart and verify reconciliation without replay. Simulate disk-full at every write and occupied destinations; preserve prior records and bytes, show partial/unknown state, and require fresh confirmation. Interrupt scans mid-batch; retain prior evidence plus an incomplete receipt. Require zero duplicate mutations and zero partial results shown as complete.

### Cycle 8: Bind recovery to the route that failed

**Current:** `recover()` captures a provider/model/AI-enabled/licence/probe/failure owner and retries only if that same owner remains mounted after `probe(true)`. The availability hook rejects retired-session results for direct callers, concurrent waiters and queued probes. Provider changes reset queued turns and history. A route reservation and request receipt are not implemented.

**Proposed:** bind each task to provider, model, task, consent revision and request ID. Recheck this tuple after awaits; changes or cancellation discard late results. Retry requires new user action on the same route with fresh minimal context. Never cross-route retry or replay partial delivery. Keep a local receipt of route, task, data categories and outcome, without prompt or transcript. Select task-specific models only from allowed routes and measured quality, latency and resource results. Connectivity never grants consent.

**Ship gates:** resolve delayed probes after changing provider, model, AI toggle or task; assert zero stale retries or late answers. Cancel during probe/generation and verify no request starts later. Simulate partial delivery; verify no replay and content-free receipts. Compare models on fixed fixtures and publish quality, P95 latency and peak memory before routing.

### Cycle 9: Treat invalid time and missed reads as unknown

**Current:** native freshness checks reject future timestamps before rounding, including subsecond differences. Home rejects malformed research dates and labels future times unavailable. File Settings coalesces status reads, bounds each at five seconds, and ignores retired adapter results. Reload reads state without replaying an action. Verified action return values survive a failed reload. Protection status has independent source deadlines. See `advisories/research.rs`, `ThreatWatch.tsx`, `FileProtectionSection.tsx` and `chat/protection-status.ts`.

**Proposed:** use wall-clock time only for displayed timestamps, and monotonic elapsed time for in-process deadlines. Invalid, future or rollback-ambiguous dates must never be fresh. Re-read authoritative status on focus and after a known action, so a dropped notification cannot leave a stale green state. Keep timeouts source-local: return partial status when one IPC read stalls, discard its late result, and allow a fresh read. Do not let clock or connectivity changes create consent or start a provider request.

**Ship gates:** test malformed and impossible calendar dates, future timestamps, system-clock rollback, timezone/DST changes, sleep/wake and repeated refresh. Drop or coalesce status notifications, reopen settings, and verify the next read reflects native state. Hold one IPC response beyond five seconds; other layers still render, the slow layer is unavailable, and its late result cannot overwrite a newer answer. Require zero future-dated “current” status and zero stale result replacing a newer one.

## Four further long-tail iterations

### Cycle 10: Checkpoint scan evidence before completion

**Current:** a scan snapshots inventory, runs the scanner, accumulates matches in memory, then saves incidents and the final report to `protection/incidents.json`. A crash before save can lose run findings. The protection store applies one 64 MiB bound to reads and serialized writes. Oversized serialized data is rejected before replacement, preserving the previous record; loaded records receive separate field validation. `report_store::write_private` syncs a private temp file, then renames it. The parent directory is not synced. See `protection/{scan,mod}.rs` and `report_store.rs`.

**Proposed:** split large scans into bounded batches. Atomically persist each batch's detections and progress before scanning the next. Record scan ID, scope, signature time, completed/skipped counts and saved incident IDs, never file contents. On restart, mark unfinished scans incomplete, preserve the prior report, and do not resume automatically. Count only committed batches. Decide separately whether parent-directory sync is required for power-loss durability.

**Ship gates:** crash around every batch write and simulate disk-full. Restart retains committed findings once, preserves the prior report, marks the new scan incomplete, and launches no scanner. Occupied/changed sources or a full incident store do not advance progress. Measure added time and storage against the 500-file/256-MiB caps before setting batch size.

### Cycle 11: Bound readiness polling and recovery

**Current:** readiness polling coalesces timer ticks while a probe is in flight, clamps provider reset delays to the signed 32-bit timer limit, and stops on a terminal result or after the polling cap. Concurrent fresh callers coalesce, but one fresh probe can queue behind an in-flight cached probe. Manual recovery clears its waiting state after 10 seconds without retrying or resending the request. The underlying IPC probe is not cancelled; a late same-owner result enables another manual check. See `useAiAvailability.ts` and `AiConnectionStatus.tsx`.

**Proposed:** make the queued fresh follow-up cancellable and add a hard deadline to each native probe. Cancel IPC where supported and reject late results after route/session changes. Keep the 10-second view wait, then allow an explicit same-route check when the old probe settles. Set measured CPU and memory budgets for readiness alongside scans and local inference.

**Ship gates:** hold a probe while advancing many timer ticks; assert one request, no queue and bounded session end. Test delays above 2^31 milliseconds, cancellation and provider/model/toggle changes, then release late results and assert no state update. Run readiness checks with scans and local inference; record peak memory, CPU and P95 latency. Recovery controls must unlock within the probe deadline.

### Cycle 12: Make software-update revocation and recovery explicit

**Current:** turning automatic updates off clears grants and increments a stored revision. The increment wraps at `u64::MAX`, avoiding the old saturation case where revocation could leave the revision unchanged; a regression test covers this. Scheduled apply checks inventory identity/version and latest target, then checks consent after metadata work just before each Homebrew launch. A revision check prevents a reviewed apply from restoring grants after revocation. The settings UI blocks refreshes during revocation, ignores stale reads, shows pending state, prevents duplicate revokes and clears old errors on success. Plans are consumed before apply and attempts are throttled for 24 hours, but per-package outcomes are not durably recorded. A running Homebrew operation can still have partial effects when stopped or timed out. See `advisories/updates.rs` and `SoftwareUpdates.tsx`.

**Proposed:** serialize revocation with the final consent-check/launch boundary so it blocks every not-yet-launched update. Treat an update already inside Homebrew as potentially partial. Persist per-package start, exit and verification outcomes. Never replay a consumed plan after timeout. Before a user retry or later scheduled attempt, refresh inventory and fixed-version metadata, verify the installed version, then require current consent for any new launch.

**Ship gates:** race revocation before and after metadata checks and at installer launch; no new launch occurs after revocation, and no grant reappears. Stop or time out Homebrew before and after a version change; restart and confirm the stored outcome is partial or verified, with no automatic replay. A retry requires fresh inventory, target and consent checks.

### Cycle 13: Keep incident observations separate from response outcomes

**Current:** rescans of the same path, hash and file identity preserve a timestamped process check; a replacement identity clears it. The UI shows full date/time and offers a fresh check. Counts reflect check time only. See `protection/scan.rs`, `protection/process.rs` and `FileProtectionSection.tsx`.

**Proposed:** store a private local incident history that separates detector observations, response attempts and verified outcomes, linked by identity. Retain results across identity changes. A past stop never proves current containment. A future assistant may summarize typed history locally or in cloud with stored consent and minimal context. Models cannot set verdicts or invoke actions. This inference follows [NIST agent-security work](https://www.nist.gov/news-events/news/2026/01/caisi-issues-request-information-about-securing-ai-agent-systems) and [OpenAI prompt-injection defenses](https://openai.com/index/designing-agents-to-resist-prompt-injection/), verified 2026-10-25.

**Ship gates:** same-identity rescans retain dated results; changed identities clear current association without deleting history. UI never labels a past stop as current. After restart, require a fresh check before claiming no matching process is observed. Without cloud consent, assert zero cloud calls; with consent, assert no paths, raw incidents or action authority enter model context.

## Talos product advantages

The durable product is not the model. Models and security feeds can be replaced. Talos can differentiate through:

- **A personal security history.** A private, structured timeline connects posture changes, software advisories, files, processes and response outcomes on one Mac.
- **Evidence-first explanations.** Each claim links to what Talos observed, when it observed it, and what it could not inspect.
- **Useful offline behavior.** Detection, incident history, core rules, model-free guidance and confirmed local actions work with no network.
- **Safe native actions.** Every action is typed, previewable, bounded, reversible where possible and checked again after execution.
- **Measured trust.** Model routes, scanner coverage, false positives, resource use and containment outcomes have published tests and limits.
- **Owner-controlled prevention.** The app learns a baseline and helps tune clear policies. the maintainer remains in control of sensitive data, privileges and automatic actions.

Avoid competing on a claim of “AI that catches everything.” The defensible claim is that Talos combines local evidence with useful models while keeping security decisions and actions auditable.

## Risks and unresolved decisions

- **False positives can cause harm.** A model confidence score is not detector confidence. Keep native evidence and calibrated deterministic policy separate from narrative confidence.
- **Indirect prompt injection can influence any model.** File names, documents and web pages may contain hostile instructions. Do not give a model system privileges, secrets, shell, or unmediated network access.
- **Cloud routing can leak sensitive details.** A user-selected cloud provider does not imply that every incident detail may be sent. Minimize and preview data, and record disclosure decisions locally.
- **A local model can be wrong or tampered with.** Pin and verify artifacts, keep the runtime bounded, measure output, and make model setup explicit. Offline execution is a privacy property, not a correctness guarantee.
- **System extensions can reduce reliability.** Entitlement approval, signing, installer lifecycle, OS changes and user recovery need product investment before prevention claims.
- **Endpoint security competes for device resources.** Scans, models, extensions and battery use interact. Measure the combined app, model and scanner, not model runtime in isolation.
- **The support claim must name its scope.** Document macOS versions, hardware, permissions, network modes, scan limits, model routes and extension availability.

## Unified local security history

Built 2026-10-27 as the first Ambient-inspired milestone. The workspace has a History tab alongside Review, Watch and AI. It projects the existing private journal into dated settings, Mac watch, file, software and research entries. Source filters and a manual refresh operate on saved records. Current-review links open the existing screens without starting checks or provider requests.

Native `security_activity` records extend the journal with closed activity, source, outcome and scope words, bounded counts, an optional opaque incident ID and a test-file flag on detections. They contain no file names, paths, hashes, email, screenshots or model text. File detections and later responses can be followed through the same incident ID. This relationship identifies the same saved file record. It does not establish causation between separate events.

File scan records cover the shared manual and Downloads-monitor path. Research and software update records cover the shared manual and scheduled paths. Entries distinguish recorded operations from verified remediation. Failed, partial and cancelled work cannot become a completed protection claim. File and software incident stores remain authoritative for current evidence and actions.

The timeline reads the bounded local journal. It does not reconstruct earlier file or software activity, provide a complete audit trail, or add telemetry to the Mac. Clearing the activity log clears its retained timeline entries. It does not erase the separate file incidents or software findings. Explicit log export includes the new records. Automatic model scope excludes them, including scope window metadata. Email review, broader app assessment, a general evidence graph and execution prevention remain proposed work.

## Primary sources

1. Apple, [Endpoint Security](https://developer.apple.com/documentation/endpointsecurity), current documentation accessed 2026-10-25. Describes event monitoring and authorization, and the required entitlement. See also [the Endpoint Security entitlement](https://developer.apple.com/documentation/BundleResources/Entitlements/com.apple.developer.endpoint-security.client).
2. Apple, [TN3134: Network Extension provider deployment](https://developer.apple.com/documentation/technotes/tn3134-network-extension-provider-deployment), revision history through 2025-08-19. Lists macOS content filters as system extensions and explains deployment requirements.
3. Apple, [Foundation Models framework](https://developer.apple.com/foundation-models-framework/), current documentation accessed 2026-10-25. Describes on-device and server models, structured generation, profiles and evaluation tools. Apple's [Private Cloud Compute security documentation](https://security.apple.com/documentation/private-cloud-compute/) is a privacy architecture reference, not evidence that Talos has third-party access.
4. OWASP GenAI Security Project, [LLM01:2025 Prompt Injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/), 2025. Covers direct and indirect prompt injection and practical mitigations.
5. NIST CAISI, [Request for Information about Securing AI Agent Systems](https://www.nist.gov/news-events/news/2026/01/caisi-issues-request-information-about-securing-ai-agent-systems), 2026-01-12. Calls out indirect injection, model compromise, misaligned actions, access constraints and evaluation.
6. OpenAI, [Designing AI agents to resist prompt injection](https://openai.com/index/designing-agents-to-resist-prompt-injection/), 2026-03-11. Describes source-sink analysis, limiting external transfer and confirmation for risky actions.
7. Anthropic, [Making frontier cybersecurity capabilities available to defenders](https://www.anthropic.com/news/claude-code-security), 2026-02-20. Describes AI-assisted vulnerability analysis, multi-stage finding review and human-approved patches. This is an adjacent software-security example, not evidence of endpoint efficacy.
8. Anthropic, [Mitigating the risk of prompt injections in browser use](https://www.anthropic.com/research/prompt-injection-defenses), 2025-11-24. Reports adaptive prompt-injection evaluation and layered safeguards, while stating that the risk remains unsolved.
9. Exaforce, [Official company information](https://www.exaforce.com/ai-info), accessed 2026-10-25. Describes Exabots across detection, triage, investigation and response, its unified security data layer, AI and agent security offering, and San Jose headquarters. These are the company's descriptions, not independent efficacy evidence.
10. Pangea, [AI security guardrails announcement](https://pangea.cloud/blog/pangea-unveils-suite-of-ai-security-guardrails-and-jailbreak-competition), 2025-02-18, and [AI Guard recipes](https://pangea.cloud/docs/ai-guard/recipes), accessed 2026-10-25. The former identifies San Francisco and announces AI Guard; the latter documents plan, tool input and tool output checks.

The roadmap's product recommendations are inferences from these platform constraints, threat guidance and Talos's current documented architecture. Vendor announcements describe their own products and results. They do not establish Talos performance.

## Addendum: lead with a guided personal assistant

Verified 2026-10-26. The default user has limited technical knowledge. The product should lead with one clear next step and explain what remains unknown in plain language. Do not make users interpret a feed, model choice or list of scanner terms before they can act.

**Current in the repo:** the beginner Home presents “Your Mac check” and “See all results.” Review presents local file and software actions, while detailed research is behind an optional security-news disclosure. Current ReviewQueue code also gives incomplete file and software checks their own review actions. File, settings and software screens keep their own detailed evidence. Talos has local model options, selected-provider chat, a zero-model Protection status answer, and default-off cloud threat research. These are separate capabilities. Talos does not yet automatically route every task between local and cloud models, and its file monitor observes changes rather than blocking execution.

**Proposed priority:** make the default path a guided loop: run a check, say what was checked, show one safe action for each finding or coverage gap, then verify the result with native evidence. For an incomplete result, say what Talos could not check and offer “Review file check” or “Review software.” Never turn missing data into a clean result. Keep research headlines and raw paths out of the beginner surface until the user opens the relevant detail. Measure completion of the first useful action, successful return to the unresolved item, and zero cases where a partial or unavailable layer is presented as clear.

**Then strengthen prevention under explicit control.** Keep deterministic local detection and native status authoritative. Evaluate local models for brief explanations and navigation, not verdicts. Offer cloud reasoning only under stored consent and only when evaluation shows a useful gain. Keep live threat research as its own cloud task with visible source and cache age. A future task may select a pre-approved local or cloud route at turn start. Never retry a partially delivered request on another provider or transfer old chat history when the route changes. Apple documents on-device Foundation Models for offline tasks and server models for workflows needing more reasoning or context. The framework requires a device that supports Apple Intelligence for Apple's own on-device model, so local availability must be checked at runtime. [Apple Foundation Models](https://developer.apple.com/documentation/FoundationModels).

The next prevention step is an entitlement and recovery study, not an “AI blocks threats” claim. Apple's Endpoint Security API can monitor events and authorize pending events, but a client needs the Endpoint Security entitlement and is packaged as a system extension. Until Talos has that approved, installed and tested, describe its scanner and Downloads watch as detection with coverage limits. Any later automatic action needs a narrow user-enabled policy, a clear pause and recovery path, and false-positive tests. [Apple Endpoint Security](https://developer.apple.com/documentation/endpointsecurity), [Apple system extensions](https://developer.apple.com/system-extensions/).

Do not claim to secure every AI agent on a Mac. Agent risk includes hostile content influencing a model and misaligned tool actions. NIST identifies indirect prompt injection and constrained deployment access as agent-security concerns. OpenAI's published guidance describes limiting impact through source/sink controls and safeguards around consequential data transfers. For Talos, the supported promise should stay bounded to native events and permissions that the app can observe, plus connectors the user explicitly configures. Never claim visibility into another agent's private prompts or context. [NIST CAISI agent security RFI](https://www.nist.gov/news-events/news/2026/01/caisi-issues-request-information-about-securing-ai-agent-systems), [OpenAI prompt-injection defenses](https://openai.com/index/designing-agents-to-resist-prompt-injection/).

**Decision:** prioritize beginner guidance and verified local outcomes before expanding model autonomy. A personal assistant becomes useful by joining trustworthy evidence to one understandable action. It becomes safer through explicit data choices, measured model routes and native authorization, not by giving a model broader access.
