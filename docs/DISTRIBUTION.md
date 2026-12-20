# Distribution

Talos Labs publishes source under [Apache-2.0](../LICENSE.md). The official macOS app has a separate build and release process. Source publication does not require a paid developer account, production feature keys, or access to the commercial distribution system.

## Source distribution

Keep `LICENSE.md`, `NOTICE`, upstream licence files, and dependency notices with redistributed source. Contributions use the same project licence. Third-party material retains its own terms.

The project name and marks identify Talos Labs. The source licence does not grant trademark rights or permission to imply that a fork is an official release.

## macOS packages

The repository's current release workflow targets direct download of a signed, notarised universal app and DMG. It can also publish an ad hoc signed preview, which macOS opens only after Open Anyway. It does not implement Mac App Store distribution.

The stable download link is `https://github.com/C00kieMonsta/talos-labs/releases/latest/download/Talos-Labs.dmg`. [RELEASE.md](RELEASE.md#download-link) explains how it resolves.

Follow [SIGNING.md](SIGNING.md) and [RELEASE.md](RELEASE.md). The person publishing an official binary is responsible for the required signing identity, distribution accounts, commercial terms, and download infrastructure. Do not put private account details or deployment credentials in this repository.

## Benchmark attribution and naming

The [rule map](CIS-MAP.md) cites section references from the NIST macOS Security Compliance Project. Preserve its attribution and upstream licence information. The map is a selected reference, not a complete benchmark implementation or a certification claim.

Review current CIS terms before using benchmark branding, certification claims, or licensed benchmark content in a commercial distribution. Relevant primary sources are [CIS terms](https://www.cisecurity.org/terms-and-conditions) and [CIS product-vendor information](https://www.cisecurity.org/cis-securesuite/cis-securesuite-product-vendor). Source licensing does not resolve third-party branding or content rights.

## Provider integrations

Review the current terms and technical requirements of each enabled AI or account provider before release. A successful local connection does not establish permission for every form of distribution. Keep provider kill switches testable and document unavailable integrations without making unsupported compatibility claims.

## Commercial feature keys

The official application retains an offline feature-key mechanism described in [LICENSING.md](LICENSING.md). It does not restrict Apache-2.0 rights in the source. Store billing, customer information, and private operational records in the distribution system, outside this repository.
