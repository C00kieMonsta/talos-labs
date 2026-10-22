# Licence-signing key backup

The source key is `~/.talos/signing.key`. This is the licence issuer's Ed25519 key, separate from the Apple Developer ID certificate. No backup has been made in this pass. The owner must choose the vault and offline drive before a copy is created.

## Storage

Recommended setup, pending the owner's choice: use the existing password manager if it supports encrypted file attachments. If choosing a new one, use 1Password and save the key as a Document in a private vault. It supports file storage and an offline Emergency Kit. Keep the recovery kit accessible without this Mac. Sources: [file storage](https://support.1password.com/files/), [Emergency Kit](https://support.1password.com/emergency-kit/). No account has been created and no key has been uploaded.

Keep two encrypted backups:

1. Import the key file as an encrypted attachment in a password manager that supports files. Name it "Talos licence-signing key". Use the file picker. Keep the key out of chat, email, Git and plain cloud folders.
2. Save an encrypted copy on an offline USB drive stored in a separate location. Disconnect the drive after the restore test. Keep the vault recovery kit and backup recovery credentials accessible without this Mac.

This follows the [Canadian Cyber Centre's backup guidance](https://www.cyber.gc.ca/en/guidance/tips-backing-your-information-itsap40002): encrypted copies, offline and offsite storage, and restore tests.

## Offline copy

GnuPG is installed on this Mac. After choosing and mounting the backup drive, run this in Terminal. Replace the drive path first. GnuPG asks for the backup passphrase through its own prompt. Do not put a passphrase in a command argument or chat.

```sh
gpg --symmetric --cipher-algo AES256 \
  --output "/Volumes/<backup-drive>/talos-licence-signing-key.pem.gpg" \
  "$HOME/.talos/signing.key"
```

Keep the existing source key. Do not generate a replacement pair as part of a backup.

## Restore test

Run from the talos-labs repo. This captures the decrypted key in memory, checks that GnuPG succeeded, then compares the derived public key with the app's pinned key. It creates no plaintext restore file and prints no private key. Disabling the symmetric-key cache makes GnuPG ask for the recovery passphrase again.

```sh
node --input-type=module -e '
    import { readFileSync } from "node:fs";
    import { createPrivateKey, createPublicKey } from "node:crypto";
    import { spawnSync } from "node:child_process";
    const source = readFileSync("apps/desktop/src/license/public-key.ts", "utf8");
    const expected = /LICENSE_PUBLIC_KEY_HEX\s*=\s*"([a-fA-F0-9]{64})"/.exec(source)?.[1];
    if (!expected) throw new Error("Pinned public key was not found");
    const result = spawnSync("gpg", ["--no-symkey-cache", "--decrypt", process.argv[1]], {
      stdio: ["inherit", "pipe", "inherit"], maxBuffer: 1024 * 1024
    });
    const bytes = result.stdout ?? Buffer.alloc(0);
    try {
      if (result.error || result.status !== 0) throw new Error("Backup decryption failed");
      const key = createPrivateKey(bytes);
      if (key.asymmetricKeyType !== "ed25519") throw new Error("Wrong signing-key type");
      const publicDer = createPublicKey(key).export({ type: "spki", format: "der" });
      const actual = publicDer.subarray(-32).toString("hex");
      if (actual !== expected.toLowerCase()) throw new Error("Backup does not match the app public key");
      console.log("Restore verified. The backup matches the app public key.");
    } finally {
      bytes.fill(0);
    }
  ' "/Volumes/<backup-drive>/talos-licence-signing-key.pem.gpg"
```

Test a vault export the same way before relying on it. A vault upload alone does not prove recovery. Record the date, storage locations and successful restore test after both copies exist. Store no passphrase or private-key contents in that record.
