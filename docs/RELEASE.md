# Cutting a release

The checklist from an Apple Developer account to the DMG on taloslabs.si. Each step says who does it: **owner only** (needs the owner's accounts, money, signature or decision) or **automated** (`.github/workflows/release.yml` does it). Signing details, the variable names and the checks are in [SIGNING.md](SIGNING.md). Why a direct download and not the Mac App Store is in [DISTRIBUTION.md](DISTRIBUTION.md).

Written 2026-10-19. No release has been cut yet, so every step below is untested end to end until the first one.

Readiness check, 2026-10-21: the local signing search found no valid identity, and the GitHub repository has no Actions secrets. AWS configuration checks need a refreshed production_signed SSO session. The aboxho shop copy matches EUR 39, the free tier and the no-admin V1, and its production build passes. The owner approved EUR 39 including VAT and continued paid features in eligible builds after the licence year. Creem's tax-inclusive price still needs configuration and verification. Seller details and legal approval remain open. See QA-REPORT, "Release readiness and native Settings routes". No release has been published.

## Once

1. **Owner only.** The owner chose Talos Labs Technologies Ltd, an England and Wales limited company to be formed, and Apple Organization membership on 2026-10-22. Incorporate the company, obtain its D-U-N-S number, then enrol in the Apple Developer Program as an Organization (USD 99 a year, local pricing at enrolment). The owner has no existing business or paid membership yet. SIGNING.md, "Organization setup before the certificate", lists the setup steps. The membership identifies the legal publisher shown on the signature. The name choice does not settle the trademark review in DISTRIBUTION.md.
2. **Owner only.** Once Organization membership is active, create the Developer ID Application certificate as the Account Holder: Certificates, Identifiers & Profiles > Certificates > + > Developer ID Application. SIGNING.md covers CSR creation and installation with the matching private key. Note the identity from `security find-identity -v -p codesigning`, for example `Developer ID Application: Company Name (TEAMID)`.
3. **Owner only.** Export the certificate with its private key from Keychain Access as a `.p12` with a strong password. Base64 it: `base64 -i DeveloperID.p12 | pbcopy`. Never commit the `.p12`.
4. **Owner only.** Pick one notarisation route.
   - App Store Connect API key (recommended for CI): App Store Connect > Users and Access > Integrations > App Store Connect API > generate a key with the Developer role. Note the issuer id and the key id, download the `.p8` once, and base64 it.
   - Or an Apple ID with an app-specific password from account.apple.com, plus the team id.
5. **Owner only.** Add the repository secrets (GitHub > Settings > Secrets and variables > Actions > Secrets), as listed in SIGNING.md, section "CI": `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, and either `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_PRIVATE_KEY` or `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`.
6. **Owner only.** Replace the all-zero licence public key in `apps/desktop/src/license/public-key.ts` if it is ever reset; the release workflow refuses the placeholder. Today it holds a real key.
7. **Owner only.** Resolve the CIS name and content question in DISTRIBUTION.md and review the draft licence in `LICENSE.md` and the site's draft terms and refund pages. The 2026-10-21 decision to ship ChatGPT and Claude without waiting for provider approval remains in force.
8. **Owner only.** Make sure a site deploy cannot delete the DMG. The site stack's `BucketDeployment` uses `prune: true`, so it would remove a file uploaded by hand. aboxho `infrastructure/lib/venture-site-stack.ts` already carries `exclude: ["download/*"]` (uncommitted on 2026-10-19). Commit it, and deploy `Aboxho-Site-taloslabs-prod` with it before or together with the first DMG upload.

## Every release

1. **Owner only.** Licences > Revoked in the admin panel: press "Copy revoked.ts" and paste it over `apps/desktop/src/license/revoked.ts`, so refunded and leaked keys stop validating in this build (LICENSING.md, "Revocation"). Note the number of ids on the page.
2. **Owner only.** Choose the version number. Set it in `apps/desktop/package.json` (the one version source), the root `package.json` and `apps/desktop/src-tauri/Cargo.toml`. `tauri.conf.json` reads the first and needs no edit. Run `cargo check` once (with `CARGO_TARGET_DIR=target-check` on the owner's Mac) so `Cargo.lock` picks up the new version, and commit the lock file with the bump. Check with `node scripts/check-versions.mjs`.
3. **Owner only.** Give the version its date in `CHANGELOG.md` and check the text says what this release changes.
4. **Owner only.** Regenerate the third-party notices: `node scripts/third-party-notices.mjs`, then commit `apps/desktop/public/third-party-notices.txt` if `git diff --exit-code` shows a change. The file carries no date, so a change means a dependency or a licence changed.
5. **Owner only.** Choose whether this build offers ChatGPT (`on` or `off`). DISTRIBUTION.md, "Open legal question 2", sets out what OpenAI says about paid closed-source apps.
6. **Owner only.** Commit, push `main`, wait for `ci.yml` to pass (the `check`, `versions` and both `killswitch` jobs), then tag: `git tag v<version> && git push origin v<version>`.
   - Tag route: before pushing the tag, set the repository variable `TALOS_RELEASE_CHATGPT_<version with dots as underscores>` (for 1.0.0, `TALOS_RELEASE_CHATGPT_1_0_0`) to `on` or `off`. The tag push starts the release; without the variable it fails at once.
   - Manual route: push the tag, then Actions > release > Run workflow, "Use workflow from" the tag, and pick `on` or `off` for `chatgpt`. The input starts on `choose`, which fails the run. If the tag push already started a run without the variable, that run has failed and can be ignored.
7. **Automated.** The release workflow: typecheck and tests, the version check against the tag, the helper with both slices, the revoked count, the signed and notarised universal app, the notarised and stapled DMG, the signature checks, and a DRAFT release with the DMG attached. It never publishes. It can run for up to six hours on the first notarisation.
8. **Owner only.** Review the draft on GitHub > Releases:
   - "Revoked licence ids in this build: N" matches the admin panel's Revoked page.
   - "ChatGPT offered in this build" is the choice you meant.
   - The check output shows `Authority=Developer ID Application`, `flags=0x10000(runtime)`, both `spctl` lines with `source=Notarized Developer ID`, `lipo` with `x86_64 arm64` for both executables, and only the apple-events entitlement.
   - The build log shows no error -1743 from the DMG step. If it does, the runner refused to drive Finder and the DMG has the plain layout (SIGNING.md, "What Tauri does", step 6).
   - If the DMG step timed out, the run summary has the submission id: `xcrun notarytool info <id>` with the same credentials, then `xcrun stapler staple` on the downloaded DMG.
9. **Owner only.** On the first signed build, and after any change to signing or entitlements: download the DMG on a Mac, install it and go through the by-hand list at the end of "Flow" in SIGNING.md (the AI helper from inside the bundle, the socket-table sections, the Automation prompt, the five user-level fixes, the Settings routes and watcher, the DMG window layout).
10. **Owner only.** Publish the draft release on GitHub.
11. **Owner only.** Put the DMG on the site at `https://taloslabs.si/download/<version>/Talos.dmg` (rename `Talos Labs_<version>_universal.dmg` to `Talos.dmg`, or change the link to the real name). See "Once", step 8, before the first upload. The bucket name is the `BucketName` output of `Aboxho-Site-taloslabs-prod`:
    `aws s3 cp "Talos Labs_<version>_universal.dmg" "s3://<BucketName>/download/<version>/Talos.dmg"`
    If that path was served before, invalidate `/download/*` on the site's CloudFront distribution.
12. **Owner only.** In the aboxho repo, `ventures/taloslabs/site`: replace `REPLACE_ME` in the download link of `download.html` (and any page that still carries the placeholder link) with the version folder, build with `pnpm --filter @ventures/taloslabs-site build`, and deploy the site (aboxho `docs/deployment.md`, "A static venture site").
13. **Owner only.** First release only: replace `prod_REPLACE_ME` in the site's `buy.html` with the Creem product id, and go through the rest of aboxho `docs/taloslabs-go-live.md` (the Creem webhook, SES, the seller's name on the privacy page, a test-mode purchase end to end).
14. **Owner only.** Download the DMG from the live site on a second Mac and open it: Gatekeeper must open it without "Open Anyway".
