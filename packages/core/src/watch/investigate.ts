import type { ModelProbeId, ProbeId, SignalId } from "../ports/watch-port";
import { MODEL_PROBE_IDS, WATCH_LIMITS } from "../ports/watch-port";

/**
 * The investigation set of DESIGN-AGENT section 4: the probes a round re-reads for a signal when
 * the judge makes no choice. A static table, mirrored by Rust's `probes::investigation_set`.
 * Empty for sig.login_items_count (no probe) and for sig.authorized_keys_changed and
 * sig.sshd_config_changed (probe.ssh_keys is Rust-only), so those items answer `no_item`.
 */

/** The non-derived probe whose listing produces each signal (Rust PROBES[].signals); null for the two signals no probe owns. */
export const SIGNAL_PROBE: Readonly<Record<SignalId, ProbeId | null>> = {
  "sig.persistence_set": "probe.persistence",
  "sig.persistence_new": "probe.persistence",
  "sig.persistence_unsigned": "probe.persistence",
  "sig.persistence_in_temp_or_hidden": "probe.persistence",
  "sig.helper_tools_count": "probe.persistence",
  "sig.login_items_count": null,
  "sig.listener_set": "probe.listeners",
  "sig.listener_new_ports": "probe.listeners",
  "sig.established_count": "probe.listeners",
  "sig.remote_access_on": "probe.remote_access",
  "sig.guest_share": "probe.file_sharing",
  "sig.share_count": "probe.file_sharing",
  "sig.firewall": "probe.firewall",
  "sig.gatekeeper": "probe.platform_integrity",
  "sig.sip": "probe.platform_integrity",
  "sig.boot_args_set": "probe.platform_integrity",
  "sig.xprotect_present": "probe.malware_protection",
  "sig.xprotect_version": "probe.malware_protection",
  "sig.xprotect_remediator_version": "probe.malware_protection",
  "sig.xprotect_scans_enabled": "probe.malware_protection",
  "sig.admin_count": "probe.accounts",
  "sig.user_count": "probe.accounts",
  "sig.hidden_user_count": "probe.accounts",
  "sig.autologin": "probe.accounts",
  "sig.profiles_count": "probe.profiles",
  "sig.mdm_enrolled": "probe.profiles",
  "sig.managed_prefs_count": "probe.profiles",
  "sig.sysext_count": "probe.system_extensions",
  "sig.kext_count": "probe.system_extensions",
  "sig.dns_manual": "probe.network_config",
  "sig.proxy_on": "probe.network_config",
  "sig.pac_url_set": "probe.network_config",
  "sig.resolvers": "probe.network_config",
  "sig.hosts_changed": "probe.hosts",
  "sig.authorized_keys_changed": "probe.ssh_keys",
  "sig.sshd_config_changed": "probe.ssh_keys",
  "sig.backup_auto": "probe.backup",
  "sig.backup_destinations": "probe.backup",
  "sig.backup_age_days": "probe.backup",
  "sig.cron_lines": "probe.scheduled_jobs",
  "sig.at_jobs": "probe.scheduled_jobs",
  "sig.legacy_startup_count": "probe.scheduled_jobs",
  "sig.lockdown_mode": "probe.lockdown_mode",
  "sig.sudoers_d_count": "probe.sudo_config",
  "sig.pam_sudo_changed": "probe.sudo_config",
  "sig.remote_logins": "probe.logins",
  "sig.load_avg": "probe.host_metrics",
  "sig.disk_free_pct": "probe.host_metrics",
  "sig.on_battery": "probe.host_metrics",
  "sig.pending_updates": "probe.updates",
  "sig.broad_extension_count": null,
  "sig.shell_startup_changed": "probe.shell_startup",
  "sig.system_shell_files_count": "probe.shell_startup",
  "sig.paths_d_changed": "probe.shell_startup",
  "sig.path_dir_writable_count": "probe.shell_startup",
  "sig.app_set": "probe.apps",
  "sig.app_new_unquarantined": "probe.apps",
  "sig.app_new_unsigned": "probe.apps",
  "sig.library_apps_count": "probe.library_apps",
  "sig.airdrop_everyone": "probe.exposure",
  "sig.internet_sharing_on": "probe.exposure",
  "sig.launch_label_masquerade": "probe.persistence",
  "sig.launch_label_masquerade_unsigned": "probe.persistence",
  "sig.login_hook_set": "probe.hooks",
  "sig.dyld_insert_set": "probe.hooks",
  "sig.authenticated_root": "probe.platform_integrity",
  "sig.pam_auth_changed": "probe.sudo_config",
};

const PERSISTENCE_ROW: readonly ProbeId[] = ["probe.persistence", "probe.listeners", "probe.scheduled_jobs"];
const LISTENER_ROW: readonly ProbeId[] = ["probe.listeners", "probe.persistence", "probe.remote_access"];

function familyRow(signalId: SignalId): readonly ProbeId[] | null {
  switch (signalId) {
    case "sig.persistence_set":
    case "sig.persistence_new":
    case "sig.persistence_unsigned":
    case "sig.persistence_in_temp_or_hidden":
      return PERSISTENCE_ROW;
    case "sig.listener_set":
    case "sig.listener_new_ports":
      return LISTENER_ROW;
    default:
      return null;
  }
}

function isModelProbe(id: ProbeId): id is ModelProbeId {
  return (MODEL_PROBE_IDS as readonly ProbeId[]).includes(id);
}

/** The probes a round re-reads for the signal without a judge: the family rows, else the one owning probe; model-choosable only, at most three. */
export function investigationSet(signalId: SignalId): readonly ModelProbeId[] {
  const family = familyRow(signalId);
  const own = SIGNAL_PROBE[signalId];
  const rows = family ?? (own === null ? [] : [own]);
  return rows.filter(isModelProbe).slice(0, WATCH_LIMITS.maxProbes);
}
