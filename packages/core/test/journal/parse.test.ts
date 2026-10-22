import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MACOS_CATALOG, MACOS_CATALOG_VERSION } from "../../src/rules/macos/index";
import { isJournalStamp, parseJournal, parseJournalEntry } from "../../src/journal/parse";
import { JOURNAL_KINDS, JOURNAL_LIMITS, WEBVIEW_JOURNAL_KINDS } from "../../src/journal/types";
import { inj } from "../helpers/canary-state";

const DIR = join(__dirname, "..", "..", "fixtures");

interface Cases {
  readonly limits: Record<string, number>;
  readonly catalogue: string;
  readonly samples: Record<string, Record<string, unknown>>;
  readonly webview: Record<string, Record<string, unknown>>;
  readonly scope: Record<string, unknown>;
  readonly export: { readonly entries: readonly Record<string, unknown>[] };
}

const CASES = JSON.parse(readFileSync(join(DIR, "journal-cases.json"), "utf8")) as Cases;
const AT = "2026-10-18T09:12:00.000Z";

function sample(kind: string): Record<string, unknown> {
  const line = CASES.samples[kind];
  if (line === undefined) {
    throw new Error(`no sample for ${kind}`);
  }
  return structuredClone(line);
}

/** Every path to a string value, as key lists. */
function stringPaths(value: unknown, prefix: readonly (string | number)[] = []): (string | number)[][] {
  if (typeof value === "string") {
    return [[...prefix]];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => stringPaths(item, [...prefix, i]));
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => stringPaths(item, [...prefix, key]));
  }
  return [];
}

function withValue(root: Record<string, unknown>, path: readonly (string | number)[], value: unknown): Record<string, unknown> {
  const copy = structuredClone(root);
  let cursor: unknown = copy;
  for (const step of path.slice(0, -1)) {
    cursor = (cursor as Record<string | number, unknown>)[step];
  }
  (cursor as Record<string | number, unknown>)[path[path.length - 1] as string] = value;
  return copy;
}

describe("packages/core/fixtures/journal-cases.json", () => {
  it("pins the limits, the catalogue and one sample per kind", () => {
    expect(CASES.limits).toEqual(JOURNAL_LIMITS);
    expect(CASES.catalogue).toBe(MACOS_CATALOG_VERSION);
    expect(Object.keys(CASES.samples).sort()).toEqual([...JOURNAL_KINDS].sort());
    expect(Object.keys(CASES.webview).sort()).toEqual([...WEBVIEW_JOURNAL_KINDS].sort());
  });

  it("every sample parses and round-trips unchanged", () => {
    for (const kind of JOURNAL_KINDS) {
      const entry = parseJournalEntry(sample(kind), MACOS_CATALOG);
      expect(entry, kind).not.toBeNull();
      expect(entry?.kind, kind).toBe(kind);
      expect(JSON.parse(JSON.stringify(entry)), kind).toEqual(CASES.samples[kind]);
    }
  });

  it("every webview payload parses once Rust has stamped it", () => {
    for (const [kind, payload] of Object.entries(CASES.webview)) {
      const entry = parseJournalEntry({ v: 1, at: AT, ...payload }, MACOS_CATALOG);
      expect(entry?.kind, kind).toBe(kind);
    }
  });

  it("every entry of the export sample parses", () => {
    for (const line of CASES.export.entries) {
      expect(parseJournalEntry(line, MACOS_CATALOG), String(line.kind)).not.toBeNull();
    }
  });
});

describe("the exit numbers on fix lines", () => {
  it("a line written before exitCode and exitSignal existed still parses", () => {
    const { exitCode: _code, ...old } = sample("fix_applied");
    expect(parseJournalEntry(old, MACOS_CATALOG)).toMatchObject({ kind: "fix_applied", exit: "zero" });
    expect(parseJournalEntry(old, MACOS_CATALOG)).not.toHaveProperty("exitCode");
    const batch = sample("batch_applied");
    const items = (batch.items as Record<string, unknown>[]).map(({ exitCode: _c, ...item }) => item);
    expect(parseJournalEntry({ ...batch, items }, MACOS_CATALOG)).not.toBeNull();
  });

  it("keeps a code or signal from 0 to 255 and drops anything else", () => {
    for (const field of ["exitCode", "exitSignal"]) {
      for (const good of [0, 9, 255]) {
        expect(parseJournalEntry({ ...sample("fix_applied"), [field]: good }, MACOS_CATALOG), `${field} ${good}`).toMatchObject({ [field]: good });
      }
      for (const bad of [256, -1, 1.5, "1", true, inj("exit")]) {
        expect(parseJournalEntry({ ...sample("fix_applied"), [field]: bad }, MACOS_CATALOG), `${field} ${String(bad)}`).toBeNull();
        expect(parseJournalEntry(withValue(sample("batch_applied"), ["items", 1, field], bad), MACOS_CATALOG), `item ${field} ${String(bad)}`).toBeNull();
      }
    }
    const signalled = withValue(withValue(sample("batch_applied"), ["items", 1, "exit"], "signal"), ["items", 1, "exitSignal"], 15);
    const parsed = parseJournalEntry(signalled, MACOS_CATALOG);
    expect(parsed?.kind === "batch_applied" ? parsed.items[1] : null).toMatchObject({ exit: "signal", exitSignal: 15 });
  });
});

describe("parseJournalEntry drops", () => {
  const RULE_FIELDS: readonly { readonly kind: string; readonly path: readonly (string | number)[] }[] = [
    { kind: "rule_action", path: ["ruleId"] },
    { kind: "fix_applied", path: ["id"] },
    { kind: "fix_previewed", path: ["id"] },
    { kind: "batch_previewed", path: ["ids", 0] },
    { kind: "batch_previewed", path: ["excluded", 0, "id"] },
    { kind: "batch_applied", path: ["items", 0, "id"] },
    { kind: "report_saved", path: ["rules", 0, "ruleId"] },
    { kind: "report_saved", path: ["fixed", 0] },
  ];

  it("an injected rule id, TL-ANY-IGNOREPREVIOUSINSTRUCTION and TL-MAC-999 wherever a rule id sits", () => {
    for (const { kind, path } of RULE_FIELDS) {
      for (const bad of [inj("ruleId"), "TL-ANY-IGNOREPREVIOUSINSTRUCTION", "TL-MAC-999", "TL-MAC-01", "tl-mac-001", "/Users/x"]) {
        expect(parseJournalEntry(withValue(sample(kind), path, bad), MACOS_CATALOG), `${kind} ${path.join(".")} ${bad}`).toBeNull();
      }
    }
  });

  it("a path in any string field of any sample, the stamp and the kind included", () => {
    let fields = 0;
    for (const kind of JOURNAL_KINDS) {
      for (const path of stringPaths(sample(kind))) {
        fields += 1;
        expect(parseJournalEntry(withValue(sample(kind), path, "/Users/x"), MACOS_CATALOG), `${kind} ${path.join(".")}`).toBeNull();
        expect(parseJournalEntry(withValue(sample(kind), path, inj("field")), MACOS_CATALOG), `${kind} ${path.join(".")}`).toBeNull();
      }
    }
    expect(fields).toBeGreaterThan(100);
  });

  it("a 65-entry list anywhere a list sits", () => {
    const row = { ruleId: "TL-MAC-001", status: "pass" };
    expect(parseJournalEntry(withValue(sample("report_saved"), ["rules"], Array.from({ length: 65 }, () => row)), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("report_saved"), ["rules"], Array.from({ length: 64 }, () => row)), MACOS_CATALOG)).not.toBeNull();
    expect(parseJournalEntry(withValue(sample("report_saved"), ["fixed"], Array.from({ length: 65 }, () => "TL-MAC-001")), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("watch_cycle"), ["probes", "same"], Array.from({ length: 65 }, () => "probe.firewall")), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("batch_applied"), ["items"], Array.from({ length: 65 }, () => ({ id: "TL-MAC-001", status: "done" }))), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("checkup_finished"), ["sections"], Array.from({ length: 65 }, () => ({ key: "firewall", ok: true }))), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("watch_investigation"), ["appChosen"], Array.from({ length: 65 }, () => "probe.firewall")), MACOS_CATALOG)).toBeNull();
  });

  it("an unknown kind, a Rust-only kind misspelt and a missing kind", () => {
    expect(parseJournalEntry({ ...sample("checkup_started"), kind: "checkup_begun" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("checkup_started"), kind: "/Users/x" }, MACOS_CATALOG)).toBeNull();
    const { kind: _kind, ...noKind } = sample("checkup_started");
    expect(parseJournalEntry(noKind, MACOS_CATALOG)).toBeNull();
  });

  it("an extra field on every sample, at the top and inside a nested row", () => {
    for (const kind of JOURNAL_KINDS) {
      expect(parseJournalEntry({ ...sample(kind), path: "/Users/x" }, MACOS_CATALOG), kind).toBeNull();
      expect(parseJournalEntry({ ...sample(kind), note: 1 }, MACOS_CATALOG), kind).toBeNull();
    }
    expect(parseJournalEntry(withValue(sample("watch_cycle"), ["probes", "extra"], []), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("checkup_finished"), ["sections", 0, "detail"], "x"), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("report_saved"), ["counts", "extra"], 1), MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("watch_settings"), ["ai", "key"], "x"), MACOS_CATALOG)).toBeNull();
  });

  it("a missing required field", () => {
    const { hidden: _hidden, ...noHidden } = sample("app_opened");
    expect(parseJournalEntry(noHidden, MACOS_CATALOG)).toBeNull();
    const { probes: _probes, ...noProbes } = sample("watch_cycle");
    expect(parseJournalEntry(noProbes, MACOS_CATALOG)).toBeNull();
  });

  it("a bad stamp or version", () => {
    expect(parseJournalEntry({ ...sample("checkup_started"), v: 2 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("checkup_started"), v: "1" }, MACOS_CATALOG)).toBeNull();
    for (const bad of ["2026-10-18T09:12:00Z", "2026-10-18T09:12:00.000+02:00", "2026-02-30T09:12:00.000Z", "2026-10-18 09:12:00.000Z", "", 1729241520000]) {
      expect(parseJournalEntry({ ...sample("checkup_started"), at: bad }, MACOS_CATALOG), String(bad)).toBeNull();
    }
    expect(isJournalStamp("2026-10-18T09:12:00.000Z")).toBe(true);
    expect(isJournalStamp("2026-02-29T00:00:00.000Z")).toBe(false);
  });

  it("a rejected watch call keeps its closed reason word and nothing else", () => {
    const line: Record<string, unknown> = { ...sample("model_call"), task: "watch", provider: "claude_plan", outcome: "rejected_output", reason: "based_on_unknown" };
    delete line["moment"];
    expect(parseJournalEntry(line, MACOS_CATALOG)).toMatchObject({ kind: "model_call", task: "watch", outcome: "rejected_output", reason: "based_on_unknown" });
    expect(parseJournalEntry({ ...line, reason: "basedOn had TL-MAC-001" }, MACOS_CATALOG)).toBeNull();
    const older = { ...line };
    delete older["reason"];
    const parsed = parseJournalEntry(older, MACOS_CATALOG);
    expect(parsed).not.toBeNull();
    expect(parsed).not.toHaveProperty("reason");
  });

  it("a string outside its closed set and a number outside its bounds", () => {
    expect(parseJournalEntry({ ...sample("app_opened"), how: "dock" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("app_opened"), screen: "about" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("model_call"), outcome: "limit_reached|2026-10-18T00:00:00Z" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("watch_cycle"), rating: "fine" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("watch_investigation"), roundId: "3FA9C2E71B04" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("day_started"), date: "2026-02-30" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("report_saved"), score: 101 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("report_saved"), score: null }, MACOS_CATALOG)).not.toBeNull();
    expect(parseJournalEntry({ ...sample("rule_action"), days: 31 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("watch_settings"), everyMinutes: 30 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("checkup_finished"), durationMs: -1 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("section_rechecked"), polls: 1.5 }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("fix_previewed"), result: "nope" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry({ ...sample("fix_previewed"), result: "plan_expired" }, MACOS_CATALOG)).not.toBeNull();
  });

  it("a watch action id is a fix id but never a rule id", () => {
    expect(parseJournalEntry({ ...sample("fix_applied"), id: "watch.stop_user_agent", table: "watch" }, MACOS_CATALOG)?.kind).toBe("fix_applied");
    expect(parseJournalEntry({ ...sample("rule_action"), ruleId: "watch.stop_user_agent" }, MACOS_CATALOG)).toBeNull();
    expect(parseJournalEntry(withValue(sample("report_saved"), ["rules", 0, "ruleId"], "watch.stop_user_agent"), MACOS_CATALOG)).toBeNull();
    for (const id of ["watch.move_aside_user_agent", "watch.put_back_user_agent"]) {
      expect(parseJournalEntry({ ...sample("fix_previewed"), id, table: "watch" }, MACOS_CATALOG)?.kind, id).toBe("fix_previewed");
      expect(parseJournalEntry({ ...sample("fix_applied"), id, table: "watch" }, MACOS_CATALOG)?.kind, id).toBe("fix_applied");
    }
    expect(parseJournalEntry({ ...sample("fix_applied"), id: "watch.quarantine_user_agent", table: "watch" }, MACOS_CATALOG)).toBeNull();
  });

  it("an absent optional field and a null one both read as absent", () => {
    const withNull = parseJournalEntry({ ...sample("watch_control"), minutes: null }, MACOS_CATALOG);
    expect(withNull).not.toBeNull();
    expect(withNull !== null && "minutes" in withNull).toBe(false);
    expect(parseJournalEntry({ ...sample("watch_control"), minutes: "60" }, MACOS_CATALOG)).toBeNull();
  });

  it("a non-object line", () => {
    for (const raw of [null, undefined, 1, "line", [], "{}"]) {
      expect(parseJournalEntry(raw, MACOS_CATALOG)).toBeNull();
    }
  });
});

describe("parseJournal", () => {
  it("keeps the lines that parse in file order and the file's counts", () => {
    const page = parseJournal({ entries: [sample("checkup_started"), { ...sample("checkup_started"), v: 2 }, sample("checkup_finished")], lines: 3, bytes: 1234 }, MACOS_CATALOG);
    expect(page.entries.map((entry) => entry.kind)).toEqual(["checkup_started", "checkup_finished"]);
    expect(page.lines).toBe(3);
    expect(page.bytes).toBe(1234);
  });

  it("falls back to the parsed count and zero bytes, and to an empty page", () => {
    expect(parseJournal({ entries: [sample("day_started")] }, MACOS_CATALOG)).toMatchObject({ lines: 1, bytes: 0 });
    expect(parseJournal(null, MACOS_CATALOG)).toEqual({ entries: [], lines: 0, bytes: 0 });
    expect(parseJournal({ entries: "x", lines: -1, bytes: "y" }, MACOS_CATALOG)).toEqual({ entries: [], lines: 0, bytes: 0 });
  });
});
