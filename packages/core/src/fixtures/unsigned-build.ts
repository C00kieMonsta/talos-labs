import type { SystemState } from "../domain/system-state";
import { DEV_MACHINE } from "./dev-machine";

/**
 * The dev machine as an ad-hoc signed build reads it: macOS hides the socket table
 * (docs/notes/socket-table-signing.md). listeners is unavailable; fileSharing still lists the
 * shares from `sharing -l`, with enabled null because the 445 listener cannot be seen.
 *
 * Expected with the v0.3 catalog: TL-MAC-018 and TL-MAC-022 unknown with permission_denied,
 * the rest as on the dev machine.
 */
export const UNSIGNED_BUILD: SystemState = {
  ...DEV_MACHINE,
  sections: {
    ...DEV_MACHINE.sections,
    listeners: { status: "unavailable", reason: "permission_denied", detail: "netstat: empty socket table" },
    fileSharing: {
      status: "ok",
      data: {
        enabled: null,
        shares: [{ path: "/Users/alice/Public", guestAccess: true }],
      },
    },
  },
};
