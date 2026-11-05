# Release process

The release workflow builds a universal macOS app, signs it, notarises the app and DMG, and creates a draft GitHub release. Publication remains a maintainer action.

## Prerequisites

- The release commit has passed contributor CI.
- The maintainer has configured the signing and notarisation secrets in [SIGNING.md](SIGNING.md).
- Release notes describe the final changes and known limitations.
- The source licence, dependency notices, and bundled assets have been reviewed.
- Commercial terms, branding, benchmark references, and enabled provider integrations have been reviewed for the intended distribution.

For the first public source release, complete [OPEN-SOURCE.md](OPEN-SOURCE.md) as well.

## Prepare the version

Update the package and Cargo version fields together. Refresh the lockfile metadata where needed, then run:

```sh
pnpm check
pnpm notices
node scripts/check-versions.mjs
```

Run the native tests and Clippy from [TESTING.md](TESTING.md). Review changes to `apps/desktop/public/third-party-notices.txt`. Add the version and date to `CHANGELOG.md`.

For an official build that accepts commercial feature keys, verify the intended public key and revocation list. Do not ship a placeholder or test issuer key. Back up the private issuer key separately as described in [KEY-BACKUP.md](KEY-BACKUP.md).

Only the repository owner creates commits, pushes code, or creates release tags under this project's Git ownership policy.

## Run the workflow

1. Commit and push the reviewed release changes. Wait for all required CI checks.
2. Create and push the version tag in the form `v<version>`.
3. In GitHub Actions, enable the release workflow if it is disabled.
4. Run `release` using that tag. Choose whether the build offers ChatGPT. The default `choose` value fails validation.
5. Wait for the build, signing, notarisation, and draft-release steps.

A tag push does not start the release workflow automatically. Do not run the release workflow against an unreviewed branch or uncommitted local changes.

## Review the draft

Verify:

- The tag, app version, changelog, and provider choice match.
- The app and both native helpers carry the expected signatures and architectures.
- The app and DMG pass notarisation and stapling checks.
- Only the intended executables are bundled.
- The bundled licence, notices, icons, and browser companion are present.
- The revocation count matches the intended official feature-key list.

Download the draft artifact and test it on a separate Mac. Check launch, permissions, collection, confirmed fixes, helper availability, menu-bar behavior, and relevant integration failures. Record what was tested and what remains unavailable.

## Publish

Publish the reviewed draft release and update the public download channel. Verify the download from that channel after publication. Keep deployment credentials and private distribution infrastructure outside this repository.

Do not mark a release as verified based only on unit tests, browser fixtures, or a successful local build.
