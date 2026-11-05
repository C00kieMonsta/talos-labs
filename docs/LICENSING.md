# Commercial feature keys

The repository is licensed under [Apache-2.0](../LICENSE.md). This document describes feature keys in the official app distribution. Those gates do not limit source-code rights under Apache-2.0. Contributors can test both tiers through browser fixtures and unit tests without a production key.

A personal licence costs €39, including VAT. One payment covers twelve months of releases. Paid features stay enabled in eligible builds after the year ends. Nothing renews automatically. The owner approved these terms on 2026-10-21. The earlier €24 price was superseded on 2026-10-20 (docs/DESIGN-TIERS.md, P2).

The licence is an offline key with no account. `updatesUntil` is the only date the app reads. Core parses and checks the key; the desktop adapter supplies the Ed25519 verifier and the public key.

## Key format

`TL1.<base64url(payload)>.<base64url(signature)>`, about 210 characters.

- `TL1` is the format prefix.
- `payload` is canonical JSON (keys sorted, UTF-8, no whitespace), base64url without padding.
- `signature` is Ed25519 over the exact payload bytes carried in the key. The verifier never re-serialises, so the issuing side and the app cannot disagree about the bytes.

## Payload

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | payload version |
| `lid` | ULID | licence id. Shown in About. Used by the revocation list. |
| `product` | `"talos-desktop"` | |
| `plan` | `"personal"` or `"business"` | informational in v0.2, shown in About, not enforced |
| `seats` | number | informational in v0.2 |
| `issuedAt` | `YYYY-MM-DD` | |
| `updatesUntil` | `YYYY-MM-DD` | last build date the key accepts |
| `tag` | 8 hex chars | first 8 hex characters of `sha256(lowercased buyer email)` |

The email is never in the key. `tag` is enough to match a leaked key against the order list.

## Validation

`parseLicense(key, verify, buildDate, revoked)` in `packages/core/src/license/parse.ts` checks, in order:

1. Format: three dot-separated parts, prefix `TL1`, both parts decode. Failure: `format`.
2. Signature, through the injected `SignatureVerifier`. Failure: `signature`.
3. Payload parses as JSON with `v: 1` (failure: `version`) and `product: "talos-desktop"` (failure: `product`).
4. `updatesUntil >= buildDate`. Failure: `build_too_new`.
5. `lid` not in the revocation set. Failure: `revoked`.

The result is a `LicenseState`: `none`, `invalid` with the reason, or `valid` with the payload. `entitled(state, feature)` is true for every `Feature` (`all_fixes`, `recheck`, `watch`, `remote_ai`) when the state is `valid` and false otherwise.

The desktop adapter stores the raw key string in `<app data>/license.key` through Tauri commands and re-verifies it on every launch. No account, no server, no phone-home, no hardware binding.

## Entering a key

There is no licence form. `LicenceField` (`apps/desktop/src/components/LicenceField.tsx`) is one component rendered inline wherever a lock appears: "Unlock" on the home's result card (`UnlockLine` in `apps/desktop/src/checkup/UnlockLine.tsx`, under the rows to fix, the set-aside rows and the closing); the count lines of the Full check-up and All checks (`LockedLine` in `apps/desktop/src/screens/SetAside.tsx`; the first count line on a screen holds the one "Unlock"); the offer under a finding's fix card and the hidden finding page (`apps/desktop/src/screens/FindingDetail.tsx`); "Unlock" under the locked ChatGPT and Claude rows of the Connect screen (`LockedNote` in `apps/desktop/src/guided/ConnectScreen.tsx`); and the Licence section of Settings. In the chat, "Unlock" on a count line opens Settings. One input, placeholder "Paste your licence key", `autoFocus` when it replaces a button.

- Paste detection. On `paste` or `input`, a trimmed value matching `/^TL1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{60,}$/` is verified after a 300 ms debounce with no button press. A value that does not match keeps an "Activate" button.
- `checking` disables the field.
- `valid`: "Licensed. Updates until <updatesUntil>" for 800 ms, then the lock is replaced by the content it hid (the fix card, the recheck) and focus moves to it. The Licence section of Settings reads "Licensed, <plan> plan, <seats> seat(s), updates until <updatesUntil>".
- `invalid`: the reason labels from the table above sit under the field with `role="alert"`; focus stays in the field.
- "Buy a licence" calls the `open_buy_page` command, which opens one fixed URL chosen in Rust, `https://taloslabs.si/shop`; the webview never passes a URL. The field stays where it is so the key can be pasted on return. The caption under the field reads "Your key arrives by email." (`BUY_CAPTION`). That web link is the one step outside the app.

The demo build accepts `TL1.DEMO` for typed entry and a second key that matches the paste regex, so the QA harness exercises both paths (`apps/desktop/qa/README.md`). The behaviour is specified in DESIGN-V02.md section 6, "Licence entry".

### The lock on the result card

Unlicensed, the result card beside the chat draws only the items the free version shows in full: a failing critical item, and a failing item the app leaves to the person in both versions (`LEFT_ALONE`). Every other failing item is counted on one line under the rows, followed by "Unlock" (docs/DESIGN-TIERS.md section 1.1). On the dev machine the card draws one ticked row, 001 "Your disk is not locked" with the note "I'll show you where", then "7 more things to fix in the full version." and "Unlock". With no row above it the line reads "All 7 are in the full version.", or "It is in the full version." for one item. The primary is "Show me where"; free never draws "Fix these for me". The set-aside rows fold the same way, into "{n} more in the full version." "Unlock" opens the same `LicenceField` in place, with its "Buy a licence" link, which calls `open_buy_page` as above.

- On `valid`: the counted items to fix are planned by `planLocked` and join the list ticked, the count line goes, and the primary becomes "Fix these for me" (`licenceAcceptedOnPanel` in `apps/desktop/src/chat/controller.ts`). 001 keeps its "Show me where" step for this check-up.
- Nothing is snoozed. The count line shows on every check-up while items are hidden, and no card about the licence lands in the chat log.
- What is hidden is a function of the report and the licence, `hiddenRuleIds(report, licensed)` in `packages/core/src/license/tier.ts`. The plan carries it as `GuidedPlan.hidden` and the Gate as `gate.hidden`. There is no free set to freeze: free makes no in-app fix, so no fix can promote another rule.

The card's shape is in DESIGN-SIMPLE.md sections 3 and 8 and DESIGN-TIERS.md section 1.1. The v0.3 paywall step, its "Not now" and its 14-day snooze are gone (DESIGN-SIMPLE.md section 7).

## Keygen

`scripts/keygen/keygen.ts` sits outside the workspace packages and uses `node:crypto` only.

```sh
pnpm exec tsx scripts/keygen/keygen.ts keypair --out ~/.talos/signing.key
pnpm exec tsx scripts/keygen/keygen.ts issue --plan personal --seats 1 --email a@b.c --updates-until 2027-10-15
pnpm exec tsx scripts/keygen/keygen.ts verify <key>
```

- `keypair` writes the private key to `--out` and prints the raw 32-byte public key as hex.
- `issue` reads the private key path from `TALOS_SIGNING_KEY`, generates a ULID for `lid`, computes `tag` from the email, signs the canonical payload and prints the key. The email is used for the hash and then discarded.
- `verify` checks a key against the public key and prints the payload.

The private key never enters the repo. Keep encrypted backups separate from the issuing machine, including an offline copy stored elsewhere. Test recovery by deriving the public key from a restored copy and comparing it with the app's public key. Backup storage is still awaiting the owner's choice; [KEY-BACKUP.md](KEY-BACKUP.md) gives the storage and restore steps. If the key is lost, every key issued so far still works, but no new keys can be issued for the shipped public key; the next build would have to ship a new public key and existing buyers would need re-issued keys.

## Issuing

The aboxho shop and admin implement key issuance (`aboxho:docs/taloslabs-licences-plan.md`): a purchase on taloslabs.si (Creem, the merchant of record) posts a webhook to `api.antoine.md`, which signs a key, stores the licence under the owner's account and emails it from `licences@taloslabs.si`; the admin panel's Licences app issues, records, looks up, resends and revokes by hand. The CLI stays for offline use; a key it issues is recorded in the admin with "Record this key" so it is listed with the others. The API must receive the same private key through SSM SecureString. Live SSM and shop setup have not been verified. The source file is the only verified copy; it still needs separate backups.

Both repos pin the format with one shared test vector: `apps/desktop/src/license/vector.ts` here (the fixture public key and the expected key) and `licence.vector.ts` in the shop. A change to the canonical JSON, the prefix, the base64url alphabet or the payload fields fails one of the two tests.

## Public key

Paste the hex printed by `keypair` into `apps/desktop/src/license/public-key.ts` as `LICENSE_PUBLIC_KEY_HEX`. The adapter wraps `@noble/ed25519` around it with a synchronous SHA-512 from `@noble/hashes`. Tests generate a throwaway pair in-process and assert it differs from `LICENSE_PUBLIC_KEY_HEX`, so a test key cannot ship by accident.

The shipped placeholder is 64 zeros. That is a small-order Ed25519 point, for which noble's default ZIP215 mode would accept a forged signature, so `createVerifier` in `apps/desktop/src/license/verifier.ts` refuses it at construction and `createVerifierOrRejectAll` falls back to a verifier that rejects every signature. A build that still carries the placeholder validates no licence at all: every key reports `invalid` with reason `signature` and the app runs unlicensed. The placeholder fails closed. CI (`.github/workflows/ci.yml`) also fails on a tag ref while `public-key.ts` still holds the zeros.

## Revocation

`apps/desktop/src/license/revoked.ts` holds a set of `lid` strings. The admin's Licences > Revoked page writes the file's text ("Copy revoked.ts"); paste it over the file before each release build, as the release checklist in SIGNING.md says. A refund in the shop revokes its licence there. It takes effect in the next build. There is no online check, so a revoked key keeps working in builds released before the revocation.

## What offline validation can and cannot do

Can:

- Reject forged or edited keys. Only the licence issuer holds the private key; the app carries the public key.
- Reject keys for another product or an older payload version.
- Reject revoked keys in builds that know about the revocation.
- Trace a leaked key to a purchase through `lid` and `tag`, both shown in About.

Cannot:

- Stop one buyer giving the key to someone else.
- Bind the key to a machine. There is no hardware fingerprint, by design.
- Stop the device owner patching the app binary.
- Revoke in builds already installed.

This is accepted. The price is €39 a year and the app changes nothing the user could not change in System Settings; the goal is to stop casual sharing and forging, not a determined attacker.

## updatesUntil

`updatesUntil` is compared with the build date, compiled into the app by a Vite `define` in `apps/desktop/vite.config.ts`. The system clock plays no part, so moving the clock back does nothing.

- A build dated on or before `updatesUntil` accepts the key indefinitely.
- A build dated after it reports `build_too_new`. The user keeps the older build and its key. A new key is only needed to run newer builds.

The licence year is the release window, twelve months from purchase. After it ends, eligible builds keep their paid features. Buy another licence only to use newer builds. There is no automatic renewal. This was approved by the owner on 2026-10-21 and matches the existing validator; no code change is needed. Revocation still applies as described above.

## Free and paid

The tiers the owner agreed on 2026-10-20 (docs/DESIGN-TIERS.md section 0, F1 to F4 and P1), as built in steps 1 to 10 of its section 3.4.

Free, with no valid key:

- F1. The full check-up. The score and grade are the real ones and count every finding.
- F2. Every critical failing finding in full, with how to fix it yourself: "Show me where" when the rule has a Settings pane, else its steps ("Show me how"). Free has no in-app fix: no "Fix these for me" and no single in-app fix. The by-hand route of a critical finding is never locked, and no critical finding carries an offer. The nine rules in `LEFT_ALONE` (`packages/core/src/guided/plan.ts`: 005, 014, 017, 018, 024, 028, 031, 035, 036) are shown in full too, since the full version adds no fix for them (owner, 2026-10-21, DESIGN-TIERS question 3).
- F3. Every other failing finding is a count with a lock, for example "7 more things to fix in the full version." with "Unlock". "For you to check" (review findings) and "Couldn't check" stay visible. A hidden finding's page shows only "This item is in the full version", one line under it and the licence field. A review finding with an in-app fix (025) shows its pane or its steps, with "I can do this for you in the full version" and the licence field under the fix card. A finding's recheck card reads "Checking one item again is in the full version. I check everything each time you open me."
- F4. Apple Intelligence on this Mac for explanations and chat answers. A ChatGPT or Claude sign-in made earlier stays stored but unused until a licence is active, and Settings says so in one line: "ChatGPT stays set up. I use it again once you have a licence." (`YOUR_AI.storedFree`, with the stored provider's name). Developer mode's Claude API key and Ollama follow the same rule.

`shownInFull(finding, licensed)` and `hiddenRuleIds(report, licensed)` in `packages/core/src/license/tier.ts` decide what free shows. Core always produces the full report.

Free runs no fix on the Mac. The Undo card of TL-MAC-017, which free could run, was removed with the 017 writer on 2026-10-21 (docs/DESIGN-V1-NO-ADMIN.md).

Paid (`Feature`; any valid licence unlocks every value, `packages/core/src/license/entitled.ts`):

- `all_fixes`: the fixes the app can make for you, "Fix these for me" and a single in-app fix. Five today, all without the administrator password: the screen lock (013), login items (025), the SSH key passphrase (029), the SSH folder (030) and AirDrop (032). A finding's page asks `gate.has("all_fixes")`. A rule whose fix is a Settings pane or steps (`deep_link` or `manual`) has the same route in both versions; since V1 runs no administrator command (docs/DESIGN-V1-NO-ADMIN.md), that includes the 16 fixes that need the administrator password.
- `recheck`: "Check again", on the home's closing and for one finding. The watch on an open Settings pane, which re-reads the rule's sections every 3 s, is not gated.
- `watch`: the menu bar watch: the tray item, the timer and its notification; Settings shows no Watch section without it. The webview reports the flag to Rust through `watch_set_profile`; Rust never verifies a key (docs/DESIGN-WATCH.md section 11, note 48).
- `remote_ai`: connecting ChatGPT or Claude (`claude_plan`, the person's own Claude Code), and in Developer mode a Claude API key or Ollama. ChatGPT and Claude use is billed to the person's own plan.

Planned, not a `Feature` value yet: the malware features, under research (DESIGN-TIERS P1 and question 15). The `Feature` type carries a comment for them and nothing else.

Both gates are product gates in the webview, not security ones. The fix gate decides which rule ids the webview sends; the fix engine binds, previews and confirms every rule the same way on both sides of it. The connected-AI gate is `providerEntitled(provider, licensed)`: unlicensed, `effectiveExplainer(stored, licensed)` in `apps/desktop/src/settings/index.ts` makes any provider but On this Mac read as On this Mac, every AI surface reads that value, and the stored choice is kept. While unlicensed the Connect screen starts no ChatGPT or Claude sign-in (`locked` in `apps/desktop/src/scan/useAiConnect.ts`). Rust adds one hold: in each process the watch makes no model call until the webview has pushed the licence it read (`WatchStore::judge_held` in `apps/desktop/src-tauri/src/watch/mod.rs`), so a stored `licensed` flag from before an expired or revoked key cannot reach ChatGPT or Claude.

`explainer` was a `Feature` until 2026-10-17. From 2026-10-17 to 2026-10-20 AI was free once connected and the three highest-point fixes were free (`freeFixRuleIds`, removed in 4041dfd).

## Not in v0.2 or v0.3

Payment provider, checkout, key delivery email, licence server, seat enforcement and hardware binding. The shop is built in aboxho but has not gone live.
