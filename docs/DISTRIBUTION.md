# Distribution: Mac App Store or direct download

Written 2026-10-19 for the owner's question "how do we do to distribute it? App store or just download link?". Sources were read on that date and re-read the same evening; the URLs are under each section. Facts and recommendations are in separate sections.

**This is not legal advice.** The two legal questions at the end need a lawyer, or a written answer from CIS and from OpenAI, before the first sale.

## Facts: what Talos Labs does that matters here

From the code at 5c54961, re-checked at 9196f0b:

- It runs fixed system programs (`defaults`, `fdesetup`, `socketfilterfw`, `sharing`, `osascript` and others) as child processes, read-only for the check-up (`src-tauri/src/exec.rs`, `src-tauri/src/collect/**`).
- It asks for an administrator password through Authorization Services and runs catalogue fixes as root (`src-tauri/src/fix/admin_authorization.rs`, docs/SECURITY-MODEL.md).
- It reads protected files when the person grants Full Disk Access.
- It sends Apple events to System Events for the login-items read (the one entitlement, docs/SIGNING.md).
- The menu bar watch starts at login through a LaunchAgent written by `tauri-plugin-autostart`, after the person turns it on.
- With Claude chosen, it downloads Anthropic's signed Claude Code binary at run time, checks its signature and runs it as a child process (docs/DESIGN-AI.md).
- With ChatGPT chosen, Rust opens a loopback listener on `127.0.0.1` for the OAuth redirect.
- It sells a yearly licence key through Creem and checks the key offline (docs/LICENSING.md).

## Facts: the Mac App Store

Review guideline 2.4.5 lists extra requirements for Mac App Store apps. Quoted:

- "(i) They must be appropriately sandboxed".
- "(ii) ... They must also be self-contained, single app installation bundles and cannot install code or resources in shared locations."
- "(iii) They may not auto-launch or have other code run automatically at startup or login without consent nor spawn processes that continue to run without consent after a user has quit the app."
- "(iv) They may not download or install standalone apps, kexts, additional code, or resources to add functionality or significantly change the app from what we see during the review process."
- "(v) They may not request escalation to root privileges or use setuid attributes."
- "(vi) They may not present a license screen at launch, require license keys, or implement their own copy protection."
- "(vii) They must use the Mac App Store to distribute updates; other update mechanisms are not allowed."

Guideline 2.5.2: apps "may not read or write data outside the designated container area, nor may they download, install, or execute code which introduces or changes features or functionality of the app, including other apps."

Guideline 3.1.1: to unlock features "you must use in-app purchase. Apps may not use their own mechanisms to unlock content or functionality, such as license keys".

Source: https://developer.apple.com/app-store/review/guidelines/

App Sandbox and child processes. Apple's `Process` documentation: "In a sandboxed app, child processes you create with this class inherit the sandbox of the parent app." Source: https://developer.apple.com/documentation/foundation/process

Privileged helpers. An Apple DTS engineer on the developer forums: "`SMJobBless` has never been usable from a sandboxed app." and, about shipping a non-sandboxed helper in a Mac App Store app, "No. This isn't possible because all code that you ship via the Mac App Store must be sandboxed." Source: https://developer.apple.com/forums/thread/763977

Fees. The App Store commission is 30%, or "15% on paid apps and Apple In-App Purchases" in the Small Business Program, open to developers whose proceeds in the previous calendar year were no more than USD 1 million. Source: https://developer.apple.com/app-store/small-business-program/

The Apple Developer Program costs USD 99 a year, for either channel. Source: https://developer.apple.com/programs/

What this means for each Talos behaviour, read against the rules above:

| Talos does | Mac App Store rule | Fit |
|---|---|---|
| Admin fixes through Authorization Services | 2.4.5(v): no escalation to root | Not allowed. Every admin fix would go. |
| Runs `/usr/bin` programs for the check-up | Children inherit the sandbox | Most reads of system settings outside the container would fail or need temporary exception entitlements that review may refuse. Not tested. |
| Full Disk Access reads | 2.5.2: no reads outside the container | Full Disk Access is a TCC grant; the sandbox still applies. Not tested. |
| Apple events to System Events | Sandbox | Needs a temporary exception entitlement. Not tested. |
| Downloads and runs Claude Code, or runs the person's own copy in `~/.local` | 2.4.5(iv), 2.5.2, children inherit the sandbox | Not allowed. |
| LaunchAgent for the watch | 2.4.5(ii), 2.4.5(iii), sandbox | Allowed only with consent and through `SMAppService` inside the bundle; the plugin's LaunchAgent file in `~/Library/LaunchAgents` is a shared location outside the container. |
| Licence key through Creem | 2.4.5(vi), 3.1.1 | Not allowed; In-App Purchase instead, with Apple's commission. |
| Loopback OAuth listener | Sandbox | Needs the network server entitlement; likely allowed. Not tested. |

## Facts: direct download

A Developer ID certificate "lets Gatekeeper verify that you're a trusted developer when people download and open your app ... from outside the Mac App Store". The notary service "Automatically scans your Developer ID-signed software" and "Assigns a ticket to let Gatekeeper know it's been notarized". Source: https://developer.apple.com/developer-id/

Review. A Mac App Store build goes through App Review for the first release and every update (2.4.5(vii): updates only through the store). A direct download goes through notarisation, which is the automated scan quoted above, not a human review.

The repo is set up for this route: hardened runtime, one entitlement, a universal build, a DMG with a background, and a release workflow that signs, notarises and drafts a GitHub release (docs/SIGNING.md, docs/RELEASE.md). The site has a download page placeholder (aboxho `ventures/taloslabs/site`).

Creem as merchant of record. Fee "3.9% + $0.40 per successful transaction". "As your Merchant of Record, we handle all refunds and chargebacks on your behalf", with tax collected and remitted for you. Source: https://www.creem.io/pricing. The shop backend already takes Creem's `checkout.completed` and `refund.created` events and revokes the key on a refund (aboxho `apps/backend/src/modules/licences`).

At EUR 39, the price since 2026-10-20 (it was EUR 24; docs/DESIGN-TIERS.md, P2), Creem's fee is about EUR 1.90 a sale: 3.9% is EUR 1.52, plus USD 0.40, about EUR 0.36 at the rate the EUR 24 figure used (EUR 1.30 a sale). The App Store's 15% would be EUR 5.85.

## Facts: other channels

Setapp. A subscription catalogue for Mac apps. Its developer page, for the membership (a 70/30 split): "We take 10% and share 20% with partners who bring you users"; and apps integrate the Setapp SDK and pass a technical review. Source: https://setapp.com/developers. Setapp members do not buy keys, so Talos would need a Setapp build that unlocks through the SDK rather than the Creem key.

Homebrew cask. Casks "must pass Homebrew's Gatekeeper checks and must not require System Integrity Protection or Gatekeeper to be disabled or bypassed". A paid app is accepted when it is "A free version that works indefinitely with optional paid features", which is the Talos model. New apps are judged on notability: "substantial, independently verifiable public interest and multiple requests for inclusion". Source: https://docs.brew.sh/Acceptable-Casks. Until then the owner can run a tap of their own (`brew tap <owner>/talos`), which needs no approval.

## Recommendation

Ship as a direct download: Developer ID signed, notarised and stapled, a DMG on taloslabs.si/download, the key sold through Creem. That is what the repo is built for.

Do not pursue the Mac App Store. The admin fixes, the Claude Code download and the licence key each break a review rule on their own, and the sandbox would also stop most of the check-up's reads. An App Store version would be a different, smaller app: a read-only check that opens System Settings for every change.

Later, optional:

- A Homebrew cask in a tap of the owner's own from the first release, and a request to `homebrew/cask` once there is public interest. Low effort: one Ruby file that points at the DMG.
- Setapp only if there is demand. It needs a second unlock path through its SDK and a second build.

## Open legal question 1: the CIS Benchmark name and content

Facts:

- The app names the benchmark: readme.md calls it "the CIS Apple macOS Benchmark"; every rule carries a `cis` section number (docs/CIS-MAP.md) and FindingDetail prints it as "CIS 2.2.1"; Settings shows a "Benchmark" row with `MACOS_CIS_EDITION`, "CIS Apple macOS 26 Tahoe Benchmark v1.0.0" (`packages/core/src/rules/macos/index.ts`); the explainer's system prompt names the same edition; two guided detail lines in `apps/desktop/src/guided/copy.ts` cite "Apple macOS 26 Benchmark, section ...".
- The site's earlier CIS wording on index.html and faq.html is now held back as an `[OWNER DECISION: CIS naming]` comment (aboxho `ventures/taloslabs/site`).
- docs/CIS-MAP.md takes the section numbers from the NIST macOS Security Compliance Project, not from the CIS PDF. That project is "licensed under Creative Commons Attribution 4.0 International Public License (CC BY 4.0)", except Apple's vendor description content. Source: https://github.com/usnistgov/macos_security/blob/main/LICENSE.md
- CIS publishes the free Benchmark PDFs under Creative Commons Attribution-NonCommercial-ShareAlike 4.0. Source: https://www.cisecurity.org/terms-and-conditions-table-of-contents (the "CIS Benchmarks (Free PDF Use)" entry) and https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode
- CIS: "CIS SecureSuite® Product Vendor Membership provides licensing rights to the CIS Benchmarks™ and/or CIS Critical Security Controls for commercial use", and "For Members integrating CIS Benchmarks into their products, this Membership includes the requirement to obtain CIS Benchmarks Certification." Pricing is on request. Source: https://cisecurity.org/cis-securesuite/pricing-and-categories/product-vendor
- The membership FAQ: fees are based on "Member's annual organizational revenue", the use of CIS Benchmarks and/or CIS Controls, the "Number of Member's tools integrating CIS Intellectual Property" and "the number of CIS Benchmarks"; certification is part of renewal and "Marketing benefits cannot be utilized prior to completing Certification." Source: https://www.cisecurity.org/cis-securesuite/pricing-and-categories/product-vendor/cis-securesuite-product-vendor-membership-faq
- The assessment certification is for a solution that "accurately assesses conformance with one or more CIS Benchmarks", submitted annually; no fee is published. Source: https://cisecurity.org/cis-securesuite/pricing-and-categories/product-vendor/cis-benchmark-assessment
- A cheaper "Supporter license" exists for organisations "with an annual revenue of under $200k USD", but the page grants it to "use the CIS Controls for commercial purposes", not the Benchmarks. Source: https://www.cisecurity.org/cis-controls-supporters
- The membership agreement is at https://cisecurity.org/terms-and-conditions-table-of-contents/cis-product-vendor-membership-agreement. Its text was not readable through the fetch tool; read it in full before deciding.
- "CIS Benchmarks" is marked as a trademark (™) on the CIS pages above.

What the owner must decide:

1. Whether the app and site name CIS at all. Options: (a) join CIS SecureSuite as a product vendor and certify; (b) drop the CIS name and section numbers from the app and the site, and describe the rules as "informed by public benchmarks, including the NIST macOS Security Compliance Project" with its CC BY 4.0 attribution; (c) ask CIS Legal in writing whether naming the benchmark and citing section numbers, with no Benchmark text, is acceptable.
2. Until then, the site track marks the CIS mentions on the site as an open decision.
3. If (b): the in-app mentions live in `packages/core/src/rules/macos/index.ts` (`MACOS_CIS_EDITION`), every rule's `cis` field, `apps/desktop/src/screens/FindingDetail.tsx`, `apps/desktop/src/screens/Settings.tsx`, `packages/core/src/explainer/system-prompt.ts`, `apps/desktop/src/guided/copy.ts` and readme.md. Most are the watch-side session's files, so the change is one coordinated pass, not a lane edit.

## Open legal question 2: Sign in with ChatGPT in a paid closed-source app

Facts:

- docs/DESIGN-AI.md line 229: "open-source apps are self-serve; a closed-source, paid app needs OpenAI's approval in a limited trial." The sign-in was verified live on 2026-10-17 through the open-source dynamic registration (`client_id=dynamic_agent_client`).
- OpenAI: "These docs explain ChatGPT plan usage for open-source and locally hosted apps. If you're interested in offering it in a paid or remotely hosted app, complete the interest form" (https://openai.com/form/sign-in-with-chatgpt-interest/). Source: https://developers.openai.com/siwc/token-sharing-open-source
- "Sign in with ChatGPT is currently available to selected commercial partners through a limited trial." and "ChatGPT plan usage is available to all open-source partners and selected private clients." Source: https://developers.openai.com/siwc/quickstart
- "Sign in with ChatGPT is currently offered to a select group of commercial partners." Source: https://developers.openai.com/siwc/request-client-id
- OpenAI's terms for the feature are at https://openai.com/policies/sign-in-with-chatgpt-terms/. The page refused the fetch tool (HTTP 403) on both reads and was not read; read it in a browser before the first release.
- Talos Labs is paid and its source is not open (LICENSE.md), so it is outside the self-serve open-source route by OpenAI's own description.
- Since 2026-10-20, connecting ChatGPT or Claude is a paid feature (docs/DESIGN-TIERS.md, F4 and P1). Unlicensed, the app answers with Apple Intelligence on this Mac and keeps a stored sign-in unused (`providerEntitled` in `packages/core/src/license/tier.ts`, `effectiveExplainer` in `apps/desktop/src/settings/index.ts`). Until then the route was free once connected; now the licence sells it.

What the owner must decide:

1. Whether to fill in OpenAI's interest form now and wait for an answer.
2. What the first release ships. The release workflow asks for the choice on every release (`chatgpt` on or off; docs/RELEASE.md). With ChatGPT off, the row reads "Not available yet" and Claude and Apple Intelligence remain.
3. Claude has its own open question (docs/DESIGN-AI.md line 231: whether an app may start the Claude sign-in for the person is not confirmed by Anthropic). Since the licence now sells the Claude route too, Anthropic's clauses are below.

Facts for Claude, read 2026-10-21 (docs/DESIGN-TIERS.md section 7, question 16):

- "preinstalling or running Claude Code in your products or services ... requires agreeing to our Commercial Terms of Service". Source: https://code.claude.com/docs/en/legal-and-compliance
- "Customers may not pay for, resell, or intermediate Claude usage on their end users' behalf. Each end user must authenticate with their own Anthropic API key, Claude subscription plan credentials, or 3P inference provider credential". Same source.
- "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users". Same source.
- The carve-out: the rule does not "prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription". Same source.
- The Consumer Terms, section 3, bar access "through automated or non-human means, whether through a bot, script, or otherwise" except "via an Anthropic API Key or where we otherwise explicitly permit it". Source: https://www.anthropic.com/legal/consumer-terms
- Talos sends its own prompts through `claude -p` under the person's Pro or Max plan, and the paid watch does it on a timer from Rust. Since 2026-10-20 the licence sells this route, which is the case the "resell, or intermediate" clause covers.

Decided by the owner on 2026-10-21 (docs/DESIGN-TIERS.md section 7, questions 14 and 16): the first release ships with ChatGPT and Claude on. It sets neither `TALOS_CHATGPT_OFF` nor `TALOS_CLAUDE_PLAN_OFF` and does not wait for an answer from OpenAI or Anthropic. The facts above still stand: OpenAI describes the paid, closed-source route as a limited trial by approval.

The owner accepted that risk on 2026-10-21. Both kill switches remain, so a later build can turn either provider off with no code change, and the paid copy follows them. Recommended follow-ups, not release gates: read OpenAI's terms page and its interest form; accept Anthropic's Commercial Terms for Talos Labs and ask Anthropic in writing whether a paid app may gate the `claude_plan` route.
