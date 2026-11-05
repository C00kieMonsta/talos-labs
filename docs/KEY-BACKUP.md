# Feature-key signing backup

The feature-key issuer's Ed25519 private key is separate from the Apple signing certificate. It must stay outside the repository, build artifacts, logs, chat, and ordinary shared folders.

## Storage

Keep two encrypted backups in separate locations. One can be an encrypted attachment in the maintainer's password manager. Keep another offline, with recovery material accessible if the issuing computer is lost.

Do not place encryption passphrases in command arguments or scripts. Use the backup tool's secure prompt. Keep only non-secret verification dates and recovery status in operational records.

## Verify recovery

1. Restore a backup into a protected temporary location or memory.
2. Confirm it contains an Ed25519 private key.
3. Derive its public key and compare it with `LICENSE_PUBLIC_KEY_HEX` in `apps/desktop/src/license/public-key.ts`.
4. Sign a synthetic payload and verify it with the public key.
5. Remove temporary plaintext material and disconnect offline storage.

A successful upload does not prove a backup can be recovered. Test the recovery path after creating or changing a backup.

## Key loss or exposure

A lost private key prevents further issuance for its public key. Existing valid signatures do not depend on keeping the issuer online.

Treat an exposed private key as compromised. Plan a new issuer key, updated public-key distribution, and any affected licence reissuance. Removing the key from the latest commit is not sufficient if it entered Git history.

Contributors never need the production issuer key. Use generated throwaway keys in tests.
