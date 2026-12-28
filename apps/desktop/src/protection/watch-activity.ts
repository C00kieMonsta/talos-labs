import type { Change, FishyKind, SettingsPane, WatchItem, WatchState } from "@talos/core";

export const SIGNAL_AREAS: Readonly<Record<FishyKind, string>> = {
  persistence: "Background startup", listener: "Network services", guard: "System defenses",
  remote: "Remote access", admin: "Administrator accounts", dns: "Network settings", backup: "Backups",
  app: "Installed apps", shell: "Shell startup", exposure: "Sharing",
};

export const SIGNAL_CHANGES: Readonly<Record<Change, string>> = {
  same: "Observed", changed: "Changed", first_seen: "First seen", appeared: "Appeared", cleared: "Cleared",
};

export const SIGNAL_SETTINGS: Partial<Readonly<Record<FishyKind, { pane: SettingsPane; label: string }>>> = {
  persistence: { pane: "login_items", label: "Open Login Items" },
  listener: { pane: "network", label: "Open Network settings" },
  guard: { pane: "security", label: "Open Privacy & Security" },
  remote: { pane: "sharing", label: "Open Sharing settings" },
  admin: { pane: "users_groups", label: "Open Users & Groups" },
  dns: { pane: "network", label: "Open Network settings" },
  backup: { pane: "time_machine", label: "Open Time Machine" },
  exposure: { pane: "sharing", label: "Open Sharing settings" },
};

export function currentSignals(state: WatchState | null, now = Date.now()): readonly WatchItem[] {
  return state?.enabled === true
    ? state.items.filter(item => item.snoozedUntil === null || Date.parse(item.snoozedUntil) <= now)
    : [];
}
