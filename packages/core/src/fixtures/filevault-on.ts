import type { SystemState } from "../domain/system-state";
import { DEV_MACHINE } from "./dev-machine";

/**
 * The dev machine with FileVault on, as Setup Assistant leaves most Macs: nothing critical fails,
 * so the free version draws no row and counts every item to fix (docs/design/DESIGN-TIERS.md section 1.1).
 */
export const FILEVAULT_ON: SystemState = {
  ...DEV_MACHINE,
  sections: {
    ...DEV_MACHINE.sections,
    diskEncryption: { status: "ok", data: { systemVolumeEncrypted: true, method: "filevault" } },
  },
};
