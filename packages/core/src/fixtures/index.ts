import type { SystemState } from "../domain/system-state";
import { ALL_UNAVAILABLE } from "./all-unavailable";
import { BATCH_MACHINE } from "./batch-machine";
import { DEV_MACHINE } from "./dev-machine";
import { FILEVAULT_ON } from "./filevault-on";
import { FRESH_INSTALL } from "./fresh-install";
import { HARDENED } from "./hardened";
import { UNSIGNED_BUILD } from "./unsigned-build";
import { WINDOWS_MINIMAL } from "./windows-minimal";

/** Every fixture by its JSON file name under packages/core/fixtures. */
export const FIXTURES: Readonly<Record<string, SystemState>> = {
  "dev-machine": DEV_MACHINE,
  hardened: HARDENED,
  "all-unavailable": ALL_UNAVAILABLE,
  "fresh-install": FRESH_INSTALL,
  "windows-minimal": WINDOWS_MINIMAL,
  "unsigned-build": UNSIGNED_BUILD,
  "filevault-on": FILEVAULT_ON,
};

export { ALL_UNAVAILABLE, BATCH_MACHINE, DEV_MACHINE, FILEVAULT_ON, FRESH_INSTALL, HARDENED, UNSIGNED_BUILD, WINDOWS_MINIMAL };
