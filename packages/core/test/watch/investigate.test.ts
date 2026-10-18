import { describe, expect, it } from "vitest";
import { MODEL_PROBE_IDS, PROBE_IDS, SIGNAL_IDS, WATCH_LIMITS } from "../../src/ports/watch-port";
import { investigationSet, SIGNAL_PROBE } from "../../src/watch/investigate";

describe("SIGNAL_PROBE", () => {
  it("has an entry for every signal, each a probe id or null", () => {
    expect(Object.keys(SIGNAL_PROBE).sort()).toEqual([...SIGNAL_IDS].sort());
    for (const id of SIGNAL_IDS) {
      const probe = SIGNAL_PROBE[id];
      if (probe !== null) expect(PROBE_IDS, id).toContain(probe);
    }
  });

  it("maps the two signals no probe owns to null and nothing else", () => {
    const orphans = SIGNAL_IDS.filter((id) => SIGNAL_PROBE[id] === null);
    expect(orphans).toEqual(["sig.login_items_count", "sig.broad_extension_count"]);
  });

  it("never names a derived probe", () => {
    for (const id of SIGNAL_IDS) expect(["probe.persistence_signatures", "probe.app_signatures"], id).not.toContain(SIGNAL_PROBE[id]);
  });
});

describe("investigationSet", () => {
  it("the persistence family re-reads persistence, listeners and scheduled jobs", () => {
    for (const id of ["sig.persistence_set", "sig.persistence_new", "sig.persistence_unsigned", "sig.persistence_in_temp_or_hidden"] as const) {
      expect(investigationSet(id), id).toEqual(["probe.persistence", "probe.listeners", "probe.scheduled_jobs"]);
    }
  });

  it("the listener family re-reads listeners, persistence and remote access", () => {
    for (const id of ["sig.listener_set", "sig.listener_new_ports"] as const) {
      expect(investigationSet(id), id).toEqual(["probe.listeners", "probe.persistence", "probe.remote_access"]);
    }
  });

  it("every other signal gives its one owning probe", () => {
    expect(investigationSet("sig.firewall")).toEqual(["probe.firewall"]);
    expect(investigationSet("sig.helper_tools_count")).toEqual(["probe.persistence"]);
    expect(investigationSet("sig.dyld_insert_set")).toEqual(["probe.hooks"]);
    expect(investigationSet("sig.library_apps_count")).toEqual(["probe.library_apps"]);
  });

  it("is empty for the two orphan signals and for a signal whose only probe is Rust-only", () => {
    expect(investigationSet("sig.login_items_count")).toEqual([]);
    expect(investigationSet("sig.broad_extension_count")).toEqual([]);
    expect(investigationSet("sig.authorized_keys_changed")).toEqual([]);
    expect(investigationSet("sig.sshd_config_changed")).toEqual([]);
  });

  it("every output is model-choosable and at most three long", () => {
    for (const id of SIGNAL_IDS) {
      const rows = investigationSet(id);
      expect(rows.length, id).toBeLessThanOrEqual(WATCH_LIMITS.maxProbes);
      expect(new Set(rows).size, id).toBe(rows.length);
      for (const probe of rows) expect(MODEL_PROBE_IDS, id).toContain(probe);
    }
  });
});
