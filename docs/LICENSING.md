# Commercial feature keys

The repository is licensed under [Apache-2.0](../LICENSE.md). This document describes the offline feature keys in the official app. Those keys do not restrict rights to use, modify, or redistribute the source.

Contributors can test free and paid states through synthetic fixtures without a production key. The [contribution guide](../CONTRIBUTING.md) explains that workflow.

## Key format

A key is an Ed25519-signed payload:

```text
TL1.<base64url payload>.<base64url signature>
```

The payload uses canonical JSON with sorted keys. It contains:

| Field | Meaning |
| --- | --- |
| `v` | Payload format version |
| `lid` | Licence identifier |
| `product` | Product identifier, `talos-desktop` |
| `plan` | `personal` or `business` |
| `seats` | Positive seat count |
| `issuedAt` | Issue date |
| `updatesUntil` | Last eligible build date |
| `tag` | Short purchase-reference tag |

The core parses and validates the payload. The desktop adapter supplies signature verification and the pinned public key. The raw entered key is stored through native licence commands.

## Build eligibility

`updatesUntil` is compared with the build date compiled into the app, not the current system clock. An eligible build keeps its paid features after the update period ends. A later build requires an eligible key.

The product's current prices and purchase terms belong to its distribution channel. They do not alter the Apache-2.0 licence.

## Key generation

`scripts/keygen/keygen.ts` provides offline key generation, issuance, and verification. Run it through `pnpm exec tsx`. The private key for signing is selected with `TALOS_SIGNING_KEY`.

```sh
pnpm exec tsx scripts/keygen/keygen.ts keypair --out /secure/path/signing.key
pnpm exec tsx scripts/keygen/keygen.ts verify '<key>' --public-key '<public-key-hex>'
```

Generate production keys only as part of the maintainer's signing process. Keep them outside the repository. Use throwaway keys for tests. [KEY-BACKUP.md](KEY-BACKUP.md) describes backup and recovery verification.

## Public key

`apps/desktop/src/license/public-key.ts` contains the public verification key. Public keys are safe to distribute. Private signing keys are not.

The verifier rejects unusable keys, including the all-zero placeholder and small-order points. Tests use generated throwaway pairs and malformed or forged inputs. The release workflow rejects an all-zero public-key placeholder.

`apps/desktop/src/license/vector.ts` and its test pin the payload and encoding contract. Keep them consistent when changing the key format.

## Revocation

`apps/desktop/src/license/revoked.ts` contains the revoked licence IDs included in a build. Refresh it from the authorised issuer before an official release.

Validation is offline. Revocation affects only builds that contain the updated list. It cannot disable a key in a previously installed build. There is no hardware fingerprint or online seat counter.

## Limits

Signatures detect forged or edited keys. They do not prevent a user from sharing a key or modifying a local build. The source licence permits modification. Do not describe feature-key validation as a security boundary that protects the user's computer.
