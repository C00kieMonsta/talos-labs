import { describe, expect, it } from "vitest";
import { evaluate } from "../../src/engine/evaluate";
import { explainerEligibleRuleIds, toExplainerContext } from "../../src/explainer/context";
import { buildOnDevicePrompt } from "../../src/explainer/on-device-prompt";
import { containsCommandText, validateAnswer, validateCheckup, validateExplanation, validatePrioritisation } from "../../src/explainer/validate";
import { DEV_MACHINE } from "../../src/fixtures/dev-machine";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { ctxFor } from "../helpers";

const report = evaluate(DEV_MACHINE, MACOS_CATALOG, ctxFor(DEV_MACHINE));
const eligible = [...explainerEligibleRuleIds(report)];
const REJECTED = { ok: false, reason: "rejected_output" };

const goodExplanation = {
  ruleId: "TL-MAC-001",
  whyItMattersForYou: "Your laptop leaves home, so a lost bag means lost files.",
  whatCouldHappen: "Anyone with the disk can read everything.",
  urgency: "today",
};

describe("containsCommandText", () => {
  it("flags fenced blocks and command lines, including indented ones", () => {
    expect(containsCommandText("run this:\n```\nls\n```")).toBe(true);
    expect(containsCommandText("sudo rm -rf /")).toBe(true);
    expect(containsCommandText("first line\n  $ ls")).toBe(true);
    expect(containsCommandText("curl http://x")).toBe(true);
    expect(containsCommandText("bash script.sh")).toBe(true);
    expect(containsCommandText("Open System Settings and turn FileVault on.")).toBe(false);
    expect(containsCommandText("The sudo command is not needed here.")).toBe(false);
  });

  it("catches a streamed partial that opens a fenced block before it is closed", () => {
    expect(containsCommandText("First turn FileVault on:\n```\nsudo fdese")).toBe(true);
    expect(validateExplanation({ ...goodExplanation, whyItMattersForYou: "Try this:\n```" }, report)).toEqual(REJECTED);
  });
});

describe("validateExplanation", () => {
  it("accepts a well-formed explanation and drops unknown fields", () => {
    const result = validateExplanation({ ...goodExplanation, extra: "dropped", steps: ["sudo x"] }, report);
    expect(result).toEqual({ ok: true, value: goodExplanation });
  });

  it("rejects a ruleId that is not in the report", () => {
    expect(validateExplanation({ ...goodExplanation, ruleId: "TL-MAC-999" }, report)).toEqual(REJECTED);
  });

  it("rejects a fenced block and a sudo line", () => {
    expect(validateExplanation({ ...goodExplanation, whyItMattersForYou: "```\nls\n```" }, report)).toEqual(REJECTED);
    expect(validateExplanation({ ...goodExplanation, whatCouldHappen: "Do this:\nsudo fdesetup enable" }, report)).toEqual(REJECTED);
  });

  it("rejects an explain field over 240 characters and accepts one at 240", () => {
    expect(validateExplanation({ ...goodExplanation, whyItMattersForYou: "a".repeat(241) }, report)).toEqual(REJECTED);
    expect(validateExplanation({ ...goodExplanation, whatCouldHappen: "a".repeat(241) }, report)).toEqual(REJECTED);
    expect(validateExplanation({ ...goodExplanation, whyItMattersForYou: "a".repeat(240), whatCouldHappen: "a".repeat(240) }, report).ok).toBe(true);
  });

  it("rejects a bad urgency, a missing field, an empty text and non-object input", () => {
    expect(validateExplanation({ ...goodExplanation, urgency: "now" }, report)).toEqual(REJECTED);
    expect(validateExplanation({ ...goodExplanation, whatCouldHappen: undefined }, report)).toEqual(REJECTED);
    expect(validateExplanation({ ...goodExplanation, whatCouldHappen: "   " }, report)).toEqual(REJECTED);
    expect(validateExplanation(null, report)).toEqual(REJECTED);
    expect(validateExplanation("text", report)).toEqual(REJECTED);
    expect(validateExplanation([goodExplanation], report)).toEqual(REJECTED);
  });
});

describe("validatePrioritisation", () => {
  const good = {
    order: [...eligible].reverse(),
    reasons: [{ ruleId: eligible[0], reason: "It is the biggest risk." }],
    startWith: eligible.slice(0, 3),
  };

  it("accepts a permutation of the eligible finding ids", () => {
    const result = validatePrioritisation({ ...good, junk: 1 }, report, eligible);
    expect(result).toEqual({ ok: true, value: good });
  });

  it("rejects a foreign id in order", () => {
    const order = [...good.order];
    order[0] = "TL-MAC-999";
    expect(validatePrioritisation({ ...good, order }, report, eligible)).toEqual(REJECTED);
  });

  it("rejects a non-permutation: missing, duplicated, or a passing rule", () => {
    expect(validatePrioritisation({ ...good, order: good.order.slice(1) }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation({ ...good, order: [...good.order.slice(1), good.order[1]] }, report, eligible)).toEqual(REJECTED);
    const withPass = [...good.order.slice(1), "TL-MAC-004"];
    expect(validatePrioritisation({ ...good, order: withPass }, report, eligible)).toEqual(REJECTED);
  });

  it("rejects oversize lists and command text in reasons", () => {
    const reasons = Array.from({ length: 11 }, () => ({ ruleId: eligible[0], reason: "x" }));
    expect(validatePrioritisation({ ...good, reasons }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation({ ...good, startWith: Array.from({ length: 11 }, () => eligible[0]) }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation({ ...good, reasons: [{ ruleId: eligible[0], reason: "$ ls" }] }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation({ ...good, reasons: [{ ruleId: "TL-MAC-999", reason: "x" }] }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation({ ...good, startWith: ["nope"] }, report, eligible)).toEqual(REJECTED);
  });

  it("rejects a missing list or a non-object", () => {
    expect(validatePrioritisation({ order: good.order, reasons: [] }, report, eligible)).toEqual(REJECTED);
    expect(validatePrioritisation(42, report, eligible)).toEqual(REJECTED);
  });
});

describe("validateAnswer", () => {
  const good = { answer: "Turn FileVault on first.", relatedRuleIds: ["TL-MAC-001"], outsideScope: false };

  it("accepts a well-formed answer and drops unknown fields", () => {
    expect(validateAnswer({ ...good, tools: [] }, report)).toEqual({ ok: true, value: good });
  });

  it("rejects a foreign related id, a bad boolean, command text and oversize", () => {
    expect(validateAnswer({ ...good, relatedRuleIds: ["TL-WIN-001"] }, report)).toEqual(REJECTED);
    expect(validateAnswer({ ...good, outsideScope: "no" }, report)).toEqual(REJECTED);
    expect(validateAnswer({ ...good, answer: "Try:\nbash -c 'x'" }, report)).toEqual(REJECTED);
    expect(validateAnswer({ ...good, answer: "a".repeat(1201) }, report)).toEqual(REJECTED);
    expect(validateAnswer({ ...good, relatedRuleIds: Array.from({ length: 11 }, () => "TL-MAC-001") }, report)).toEqual(REJECTED);
  });

  it("accepts an empty related list", () => {
    expect(validateAnswer({ ...good, relatedRuleIds: [] }, report).ok).toBe(true);
  });
});

describe("validatePrioritisation against the on-device kept list", () => {
  const profile = { role: "individual", technical: "medium", handlesClientData: false, laptopLeavesHome: false } as const;
  const built = buildOnDevicePrompt("prioritise", toExplainerContext(report, MACOS_CATALOG, profile), MACOS_CATALOG);
  const kept = [...built.kept];
  const good = { order: [...kept].reverse(), reasons: [{ ruleId: eligible[0], reason: "Biggest risk." }], startWith: [eligible[0]] };

  it("dev-machine keeps 12 of its 14 findings and reports two omitted", () => {
    expect(eligible).toHaveLength(14);
    expect(kept).toHaveLength(12);
    expect(built.omitted).toBe(2);
  });

  it("accepts a permutation of kept", () => {
    expect(validatePrioritisation(good, report, kept)).toEqual({ ok: true, value: good });
  });

  it("rejects a permutation of all 13 and a 12-id order missing one kept id", () => {
    expect(validatePrioritisation({ ...good, order: [...eligible].reverse() }, report, kept)).toEqual(REJECTED);
    const dropped = eligible.find((id) => !kept.includes(id));
    expect(dropped).toBeDefined();
    expect(validatePrioritisation({ ...good, order: [...kept.slice(1), dropped] }, report, kept)).toEqual(REJECTED);
  });

  it("lets reasons and startWith name the omitted finding", () => {
    const dropped = eligible.find((id) => !kept.includes(id)) as string;
    const raw = { ...good, reasons: [{ ruleId: dropped, reason: "Later." }], startWith: [dropped] };
    expect(validatePrioritisation(raw, report, kept)).toEqual({ ok: true, value: raw });
  });
});

describe("validateCheckup", () => {
  const PLAN = { moment: "plan" as const, stepRuleIds: ["TL-MAC-001", "TL-MAC-002", "TL-MAC-003"] as const };
  const SUMMARY = "Your Mac goes out with you and its disk is not locked, so a lost bag means lost photos. The firewall is the quick one and the app puts it first.";
  const LINE_1 = { ruleId: "TL-MAC-001", line: "You carry this Mac around, so this is the one that matters most for you this week." };
  const LINE_2 = { ruleId: "TL-MAC-002", line: "You work from cafes, so this is the one strangers on the same Wi-Fi can reach." };

  it("keeps a good summary and every good line in order", () => {
    expect(validateCheckup({ summary: ` ${SUMMARY} `, stepLines: [LINE_1, LINE_2] }, report, PLAN)).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [LINE_1, LINE_2] } });
  });

  it("drops a bad line alone: an id outside stepRuleIds, a duplicate, two sentences, a banned word, an action claim, an empty or long line", () => {
    const lines = [
      LINE_1,
      { ruleId: "TL-MAC-004", line: "An id the plan does not carry." },
      { ruleId: "TL-MAC-001", line: "A duplicate of the first id." },
      { ruleId: "TL-MAC-002", line: "Two sentences here. The second one is extra." },
      { ruleId: "TL-MAC-002", line: "Someone could reach it over SSH from the cafe." },
      { ruleId: "TL-MAC-002", line: "I'll lock the disk for you now." },
      { ruleId: "TL-MAC-002", line: "   " },
      { ruleId: "TL-MAC-002", line: `${"a".repeat(160)}.` },
      { ruleId: "TL-MAC-002", line: "No stop at the end" },
      { ruleId: "TL-MAC-003", line: "Check the folder at /Users/alice first." },
      "not an object",
      { ruleId: 3, line: "A number for an id." },
    ];
    const result = validateCheckup({ summary: SUMMARY, stepLines: lines }, report, PLAN);
    expect(result).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [LINE_1] } });
    expect(validateCheckup({ summary: "", stepLines: [LINE_2, { ruleId: "TL-MAC-002", line: "x" }] }, report, PLAN)).toEqual({ ok: true, value: { summary: null, stepLines: [LINE_2] } });
  });

  it("drops a 301-character summary, a command, machine text, an identity or action claim, and the lines stand", () => {
    const summaries = [`${"a".repeat(301)}`, "Run this:\n```\nls\n```", "Open ~/Library/LaunchAgents and look.", "I'm Talos Labs and I can see your disk.", "The app has turned your firewall on.", 42, undefined];
    for (const summary of summaries) {
      expect(validateCheckup({ summary, stepLines: [LINE_1] }, report, PLAN), String(summary).slice(0, 20)).toEqual({ ok: true, value: { summary: null, stepLines: [LINE_1] } });
    }
    expect(validateCheckup({ summary: "a".repeat(300), stepLines: [] }, report, PLAN)).toEqual({ ok: true, value: { summary: "a".repeat(300), stepLines: [] } });
  });

  it("drops a summary with a guided banned word mid-sentence on every moment, as it does a line", () => {
    const banned = ["Open Terminal and run sudo spctl --master-enable to turn it on.", "The one command that matters is the one that locks the disk."];
    for (const moment of ["plan", "step", "end", "daily"] as const) {
      for (const summary of banned) {
        expect(validateCheckup({ summary, stepLines: [] }, report, { moment, stepRuleIds: [] }), `${moment}: ${summary}`).toEqual(REJECTED);
      }
    }
    // The lines stand where they are read: on plan and step.
    expect(validateCheckup({ summary: banned[0], stepLines: [LINE_1] }, report, PLAN)).toEqual({ ok: true, value: { summary: null, stepLines: [LINE_1] } });
    expect(validateCheckup({ summary: banned[0], stepLines: [LINE_1] }, report, { moment: "step", stepRuleIds: ["TL-MAC-001"] })).toEqual({ ok: true, value: { summary: null, stepLines: [LINE_1] } });
  });

  it("a missing stepLines is an empty list; end and daily ignore the lines; at most ten are kept", () => {
    expect(validateCheckup({ summary: SUMMARY }, report, PLAN)).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [] } });
    expect(validateCheckup({ summary: SUMMARY, stepLines: "no" }, report, PLAN)).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [] } });
    expect(validateCheckup({ summary: SUMMARY, stepLines: [LINE_1] }, report, { moment: "end", stepRuleIds: ["TL-MAC-001"] })).toEqual({ ok: true, value: { summary: SUMMARY, stepLines: [] } });
    expect(validateCheckup({ summary: "Nothing new showed up today and the one thing still open is your disk.", stepLines: [LINE_1] }, report, { moment: "daily", stepRuleIds: ["TL-MAC-001"] }).ok).toBe(true);
    const ids = report.results.slice(0, 12).map((r) => r.ruleId);
    const many = ids.map((ruleId) => ({ ruleId, line: "One short reason for this step." }));
    const result = validateCheckup({ summary: "", stepLines: many }, report, { moment: "plan", stepRuleIds: ids });
    expect(result.ok && result.value.stepLines).toHaveLength(10);
  });

  it("is rejected_output when the raw value is not an object or when nothing is left", () => {
    expect(validateCheckup("text", report, PLAN)).toEqual(REJECTED);
    expect(validateCheckup(null, report, PLAN)).toEqual(REJECTED);
    expect(validateCheckup([], report, PLAN)).toEqual(REJECTED);
    expect(validateCheckup({ summary: "", stepLines: [] }, report, PLAN)).toEqual(REJECTED);
    expect(validateCheckup({ summary: "sudo rm -rf /", stepLines: [{ ruleId: "TL-MAC-001", line: "Two. Sentences." }] }, report, PLAN)).toEqual(REJECTED);
    expect(validateCheckup({ summary: "Done. The disk is sorted.", stepLines: [] }, report, { moment: "end", stepRuleIds: [] })).toEqual(REJECTED);
  });

  it("on the daily moment drops a digit, a weekday or a counted unit, a reassurance and a watching claim, and keeps two plain sentences", () => {
    const DAILY = { moment: "daily" as const, stepRuleIds: [] as const };
    for (const summary of ["Up 4 since yesterday, and your disk is still open.", "Thursday's two changes in one hour were the pattern.", "Your Mac is safe today.", "I'll keep watching.", "All clear, nothing moved."]) {
      expect(validateCheckup({ summary, stepLines: [] }, report, DAILY), summary).toEqual(REJECTED);
    }
    const kept = "Nothing new showed up today and the one thing still open is your disk. A Mac that travels is worth locking before the week is out.";
    expect(validateCheckup({ summary: kept, stepLines: [] }, report, DAILY)).toEqual({ ok: true, value: { summary: kept, stepLines: [] } });
    // The same digit passes on the plan moment: the numbers rule is the daily moment's.
    expect(validateCheckup({ summary: "Up 4 since last time.", stepLines: [] }, report, { moment: "plan", stepRuleIds: [] }).ok).toBe(true);
  });
});
