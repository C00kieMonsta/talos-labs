# Distribution: Mac App Store or direct download

Written 2026-10-19 for the owner's question "how do we do to distribute it? App store or just download link?". Sources were read on that date and re-read the same evening; the URLs are under each section. Facts and recommendations are in separate sections.

The owner accepted the ChatGPT and Claude policy risk on 2026-10-21 and chose to ship both without waiting for provider approval, as recorded at the end. CIS references and the draft licence, terms and refund text still need the owner's decision and review before the first sale.

## Facts: what Talos Labs does that matters here

From the V1 code after 8f535e7, re-checked on 2026-10-21:

- It runs fixed system programs (`defaults`, `fdesetup`, `socketfilterfw`, `sharing`, `osascript` and others) as child processes, read-only for the check-up (`src-tauri/src/exec.rs`, `src-tauri/src/collect/**`).
- V1 runs five catalogue fixes with the user's permissions. Changes that need administrator access open System Settings or give manual steps (docs/DESIGN-V1-NO-ADMIN.md).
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

Do not pursue the Mac App Store. The Claude Code download and the external licence key each conflict with the review rules described above, and the sandbox would also stop most of the check-up's reads. An App Store version would be a different, smaller app: a read-only check that opens System Settings for every change.

Later, optional:

- A Homebrew cask in a tap of the owner's own from the first release, and a request to `homebrew/cask` once there is public interest. Low effort: one Ruby file that points at the DMG.
- Setapp only if there is demand. It needs a second unlock path through its SDK and a second build.

## Publisher identity before the first sale

Owner decision, 2026-10-22: use a limited company registered in England and Wales named **Talos Labs Technologies Ltd**, with Apple Organization membership. The owner has no existing business or paid membership. The name is selected, not reserved or trademark-cleared. The jurisdiction is selected. Incorporation, registered office, company number and contact details remain open. SIGNING.md, "Organization setup before the certificate", gives the dependency order. Legal placeholders must not present the proposed company as already formed.

The legal-name field in the app licence identifies who licenses and supports Talos. Creem is separately the merchant of record at checkout. Creem handles applicable checkout sales taxes and VAT; the developer remains responsible for business registration and direct taxes on payouts. Source: [Creem Merchant Terms](https://www.creem.io/terms), sections 3.4.9, 9 and 22.

The owner lives in the UK and is Belgian. Nationality does not establish where the business operates or determine UK tax residence. The selected publisher will be a UK company, a separate legal entity with its own filings and records. Its legal name, company number, registered office and registration jurisdiction must appear in the required website disclosures. Source: [company disclosures](https://www.gov.uk/running-a-limited-company/signs-stationery-and-promotional-material).

Name check, 2026-10-22: [Companies House lists an active TALOS LABS LTD, company 16239167](https://find-and-update.company-information.service.gov.uk/company/16239167), incorporated on 10 February 2025, with software-development activities. The owner selected Talos Labs Technologies Ltd after reviewing the alternatives below. Product-brand and trademark rights remain a separate check. This lookup does not establish whether the Talos Labs product name can be used. Source: [company and trading-name rules](https://www.gov.uk/limited-company-formation/choose-company-name).

The owner asked for a name around "Talos Labs" on 2026-10-22. Direct, read-only checks against the Companies House name-availability checker returned the following. The existing name was checked as a control and returned a same-name conflict with 16239167. The candidate results are not reservations or trademark clearance. Companies House's "too like" rules still apply.

| Candidate | Checker result on 2026-10-22 |
|---|---|
| [Talos Labs Technologies Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Labs+Technologies+Ltd) | No exact company name matches found |
| [Talos Forge Labs Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Forge+Labs+Ltd) | No exact company name matches found |
| [Talos Foundry Labs Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Foundry+Labs+Ltd) | No exact company name matches found |
| [Talos Works Labs Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Works+Labs+Ltd) | No exact company name matches found |
| [Talos Labs Software Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Labs+Software+Ltd) | No exact company name matches found |
| [Talos Labworks Ltd](https://find-and-update.company-information.service.gov.uk/company-name-availability?q=Talos+Labworks+Ltd) | No exact company name matches found |

The owner selected **Talos Labs Technologies Ltd** on 2026-10-22. Talos Forge Labs Ltd and Talos Foundry Labs Ltd remain unused alternatives. No incorporation application has been submitted or paid for. The returned HTML and JSON results are under `/private/tmp/talos-v1-qa-20261022/company-naming/`.

The brand review found a direct cybersecurity overlap: [Cisco's trademark list](https://www.cisco.com/c/en/us/about/legal/trademarks.html) includes Talos as a registered mark, and [Cisco's UK Talos page](https://www.cisco.com/site/uk/en/products/security/talos/index.html) describes its threat intelligence and security products. This does not by itself determine infringement, but it is a concrete reason to obtain trademark advice before using a Talos name for this security app. Adding Labs, Technologies or another word is not established as resolving the issue. No UKIPO registration status has been independently verified. The official search is linked from [UKIPO's search guide](https://www.gov.uk/search-for-trademark).

Supply a lawful business address at which notices can be received. A brand name alone does not identify the legal publisher. UK online-selling guidance requires business contact details and an address. Choosing a Belgian address without a business basis does not make UK tax obligations disappear. UK residents normally pay UK tax on worldwide income, subject to applicable relief. An existing Belgian business or residence ties need a cross-border assessment. Sources: [online selling](https://www.gov.uk/online-and-distance-selling-for-businesses/online-selling), [UK residence](https://www.gov.uk/tax-foreign-income/residence), [UK-Belgium treaty](https://www.gov.uk/government/publications/belgium-tax-treaties/1987-uk-belgium-double-taxation-convention-in-force).

Changing contact details is simpler than changing the legal entity. A later company or country change can require contract and IP transfers, updated privacy information, tax records, and new payment-provider checks. Creem's terms require prior written consent to transfer the merchant agreement. Apple reviews membership identity changes and individual-to-organization conversion. Source: [Apple membership changes](https://developer.apple.com/help/account/membership/updating-your-account-information). Existing buyer rights and records must be preserved. A publisher change alone is not a reason to rotate the Ed25519 licence key; ownership and secure custody of that key must be part of any transfer.

The company must exist and its details must be confirmed before the draft legal pages are filled in or Organization membership is requested. Establish company ownership of the app's IP and licence-signing assets as part of setup. If UK and Belgian obligations overlap, get a UK-Belgium accountant to check the structure before the first sale. The licence's governing-law clause is a separate legal choice and remains a placeholder.

Relocation planning, 2026-10-22: the owner chose England and Wales and expects a possible move back to Belgium in one to three years. A director may live abroad while the company retains its required UK registered office. Source: [UK director requirements](https://www.gov.uk/limited-company-formation/appoint-directors-and-company-secretaries). Managing the company from Belgium can bring it within Belgian company-tax rules. Article 4(3) of the current synthesised UK-Belgium treaty uses the place of effective management for a company resident in both countries. This needs an assessment of actual management, not an address-only change. Sources: [Belgian company-tax scope](https://www.belgium.be/fr/impots/impot_sur_les_revenus/societes), [UK-Belgium treaty](https://www.gov.uk/government/publications/belgium-tax-treaties/synthesised-text-of-the-multilateral-instrument-and-the-1987-uk-belgium-double-taxation-convention-as-amended-in-force). Belgian residents must report worldwide income; the treatment of salary and dividends needs separate review. Source: [Belgian foreign-income guidance](https://fin.belgium.be/nl/particulieren/internationaal/buitenlandse-inkomsten-rekeningen/buitenlandse-inkomsten). No move date, salary plan or cross-border tax calculation has been agreed.

Cost reference checked 2026-10-22: Companies House charges GBP 100 for online incorporation and GBP 50 for the confirmation statement in each payment year, with no different limited-company fee listed for Scotland or Northern Ireland. Source: [official fees](https://www.gov.uk/government/publications/companies-house-fees/companies-house-fees). Apple membership is USD 99 per year with local pricing. Accountancy and registered-office services are additional. As one UK accountancy example, [Crunch's standard limited-company service](https://www.crunch.co.uk/what-we-do/accounting-limited-companies) lists a starting price of GBP 94 plus VAT per month before its introductory discount, equivalent to GBP 1,128 plus VAT for twelve full-price months. This is not a quote for Talos or for UK-Belgium support. A Belgian SRL/BV requires a notarial deed and financial plan; obtain a specific setup quote before comparing total costs. Source: [Belgian company formation](https://business.belgium.be/start-a-business/register-your-business/register-as-a-company).

## Open legal question 1: the CIS Benchmark name and content

CIS means the Center for Internet Security. Its macOS Benchmark is a numbered set of security configuration recommendations. The app's labels such as "CIS 2.2.1" map Talos checks to that document. This is a benchmark citation, not evidence that CIS has certified or endorsed Talos. CIS offers commercial product licensing and certification; the right to integrate benchmark material needs to be resolved before release.

Recommendation for V1, not an owner decision: present the checks as Talos security checks and remove public CIS branding and section labels, while retaining the applicable NIST attribution. Audit any benchmark-derived text and implementation source as part of that change. Removing labels alone does not establish permission to use copied material. The alternative is written guidance or a commercial licence from CIS. No CIS labels have been removed in this pass.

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
