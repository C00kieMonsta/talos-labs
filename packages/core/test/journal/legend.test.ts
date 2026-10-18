import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { JOURNAL_LEGEND } from "../../src/journal/legend";
import { JOURNAL_KINDS, SCOPE_GAPS } from "../../src/journal/types";
import { MACOS_CATALOG_VERSION } from "../../src/rules/macos/index";
import { sentencesOf } from "../helpers";

const DIR = join(__dirname, "..", "..", "fixtures");
const legendText = readFileSync(join(DIR, "journal-legend.json"), "utf8");
const cases = JSON.parse(readFileSync(join(DIR, "journal-cases.json"), "utf8")) as { readonly catalogue: string; readonly export: { readonly legend: unknown } };

describe("packages/core/fixtures/journal-legend.json", () => {
  it("equals JOURNAL_LEGEND, which Rust includes verbatim", () => {
    expect(JSON.parse(legendText)).toEqual(JOURNAL_LEGEND);
    expect(Object.keys(JSON.parse(legendText) as object)).toEqual(["about", "neverHolds", "kinds", "gaps"]);
  });

  it("has one sentence per kind and one row per gap", () => {
    expect(Object.keys(JOURNAL_LEGEND.kinds).sort()).toEqual([...JOURNAL_KINDS].sort());
    expect(Object.keys(JOURNAL_LEGEND.gaps)).toEqual([...SCOPE_GAPS]);
    for (const [kind, sentence] of Object.entries(JOURNAL_LEGEND.kinds)) {
      expect(sentencesOf(sentence).length, kind).toBe(1);
      expect(sentence.endsWith("."), kind).toBe(true);
    }
    for (const [gap, sentence] of Object.entries(JOURNAL_LEGEND.gaps)) {
      expect(sentencesOf(sentence).length, gap).toBe(1);
      expect(sentence.endsWith("."), gap).toBe(true);
    }
    expect(sentencesOf(JOURNAL_LEGEND.about).length).toBe(1);
    expect(sentencesOf(JOURNAL_LEGEND.neverHolds).length).toBe(1);
  });

  it("names no path, no slash and no rule, probe or signal id", () => {
    for (const text of [JOURNAL_LEGEND.about, JOURNAL_LEGEND.neverHolds, ...Object.values(JOURNAL_LEGEND.kinds), ...Object.values(JOURNAL_LEGEND.gaps)]) {
      expect(text).not.toContain("/");
      expect(text).not.toMatch(/TL-|probe\.|sig\./);
    }
  });

  it("the cases fixture's catalogue is the macOS catalogue version and its export carries the legend", () => {
    expect(cases.catalogue).toBe(MACOS_CATALOG_VERSION);
    expect(cases.export.legend).toEqual(JOURNAL_LEGEND);
  });
});
