import type { FixChoice, RuleId, Section, SectionKey, ServiceState, SystemStateSections } from "@talos/core";
import { HARDENED } from "@talos/core";

/** A demo fix that ended ok: the rule, the choice it ran with and the sections the real engine rechecks. */
export interface DemoApplied {
  readonly ruleId: RuleId;
  readonly choice: FixChoice;
  readonly recheck: readonly SectionKey[];
}

type DataOf<K extends SectionKey> = SystemStateSections[K] extends Section<infer T> ? T : never;

/** null when the section has no data to change. */
type Effect = (sections: SystemStateSections, choice: FixChoice) => SystemStateSections | null;

function on<K extends SectionKey>(key: K, change: (data: DataOf<K>, choice: FixChoice) => DataOf<K>): Effect {
  return (sections, choice) => {
    const section = sections[key] as Section<DataOf<K>>;
    if (section.status !== "ok") return null;
    return { ...sections, [key]: { status: "ok", data: change(section.data, choice) } } as SystemStateSections;
  };
}

const OFF: ServiceState = { serviceLoaded: false, listeningPort: null };

const chosenPath = (choice: FixChoice): string | null => ("path" in choice ? choice.path : null);

/**
 * Per in-app rule, only the fields its catalogue row changes: the row's command and its `expect` in
 * src-tauri/src/fix/catalog.rs, in the core field names the rule reads. The listeners section is
 * left as it was.
 */
export const DEMO_FIX_EFFECTS: Readonly<Partial<Record<RuleId, Effect>>> = {
  "TL-MAC-002": on("firewall", (d) => ({ ...d, enabled: true })),
  "TL-MAC-003": on("firewall", (d) => ({ ...d, stealthMode: true })),
  "TL-MAC-007": on("updates", (d) => ({ ...d, automaticCheck: true, automaticDownload: true })),
  "TL-MAC-008": on("updates", (d) => ({ ...d, autoInstallOs: true })),
  "TL-MAC-009": on("updates", (d) => ({ ...d, autoInstallSecurityResponses: true })),
  "TL-MAC-011": on("updates", (d) => ({ ...d, appStoreAutoUpdate: true })),
  "TL-MAC-013": on("screenLock", (d) => ({ ...d, screensaverIdleSeconds: 1200 })),
  "TL-MAC-015": on("accounts", (d) => ({ ...d, guestEnabled: false })),
  "TL-MAC-016": on("accounts", (d) => ({ ...d, autoLoginEnabled: false })),
  // The undo takes the app's entry out; the demo's stock rules then read 4 again.
  "TL-MAC-017": on("passwordPolicy", (d, choice) =>
    choice.kind === "revert" ? { ...d, minLength: 4, setByApp: false } : { ...d, minLength: Math.max(d.minLength ?? 0, 15), setByApp: true },
  ),
  "TL-MAC-019": on("remoteAccess", (d) => ({ ...d, ssh: OFF })),
  "TL-MAC-020": on("remoteAccess", (d) => ({ ...d, screenSharing: OFF })),
  "TL-MAC-021": on("remoteAccess", (d) => ({ ...d, remoteManagement: d.remoteManagement === null ? null : OFF })),
  "TL-MAC-022": on("fileSharing", (d, choice) => ({
    ...d,
    shares: d.shares.map((share) => (share.path === chosenPath(choice) ? { ...share, guestAccess: false } : share)),
  })),
  "TL-MAC-029": on("ssh", (d, choice) => ({
    ...d,
    keys: d.keys.map((key) => (key.path === chosenPath(choice) ? { ...key, encrypted: true } : key)),
  })),
  "TL-MAC-030": on("ssh", (d) => ({
    ...d,
    dirMode: "700",
    keys: d.keys.map((key) => (key.mode === null ? key : { ...key, mode: "600" })),
  })),
  "TL-MAC-032": on("remoteAccess", (d) => ({ ...d, airdrop: "off" as const })),
  "TL-MAC-033": on("remoteAccess", (d) => ({ ...d, remoteAppleEvents: d.remoteAppleEvents === null ? null : OFF })),
  "TL-MAC-034": on("remoteAccess", (d) => ({
    ...d,
    internetSharing: false,
    internetSharingService: d.internetSharingService === null ? null : OFF,
  })),
};

/**
 * The fixture after one demo fix. A rule with no effect, or whose section has no data, gets its
 * recheck sections from HARDENED, as every demo fix did before.
 */
export function applyDemoFix(sections: SystemStateSections, applied: DemoApplied): SystemStateSections {
  const next = DEMO_FIX_EFFECTS[applied.ruleId]?.(sections, applied.choice) ?? null;
  if (next !== null) return next;
  const swapped = { ...sections } as Record<SectionKey, unknown>;
  for (const key of applied.recheck) swapped[key] = HARDENED.sections[key];
  return swapped as SystemStateSections;
}
