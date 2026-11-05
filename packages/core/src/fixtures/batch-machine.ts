import type { SystemState } from "../domain/system-state";
import { DEV_MACHINE } from "./dev-machine";

/**
 * The dev machine with the screen saver at an hour and the .ssh folder readable by others: with AirDrop open to
 * everyone, three password-free in-app fixes fail together, so the plan has a batch (docs/design/DESIGN-V1-NO-ADMIN.md):
 * [013, 032] at the low level, where the .ssh rule (030) is technical, and [013, 030, 032] above it.
 * A test fixture only: it is not in FIXTURES, so no JSON file is emitted for it.
 */
export const BATCH_MACHINE: SystemState = {
  ...DEV_MACHINE,
  sections: {
    ...DEV_MACHINE.sections,
    screenLock: { status: "ok", data: { requirePassword: true, delaySeconds: 0, screensaverIdleSeconds: 3600 } },
    ssh: {
      status: "ok",
      data: {
        dirExists: true,
        dirMode: "755",
        keys: [
          { path: "/Users/alice/.ssh/id_ed25519", format: "openssh", encrypted: false, mode: "600" },
          { path: "/Users/alice/.ssh/aws-eu-west-1.pem", format: "pem", encrypted: false, mode: "600" },
        ],
      },
    },
  },
};
