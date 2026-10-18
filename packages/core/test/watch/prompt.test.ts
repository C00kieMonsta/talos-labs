import { describe, expect, it } from "vitest";
import { evaluate } from "../../src/engine/evaluate";
import { WATCH_INSTRUCTIONS_BLOCK, watchRequestBody } from "../../src/explainer/remote";
import { buildSystemPrompt } from "../../src/explainer/system-prompt";
import { toWatchContext, type WatchContextInput } from "../../src/explainer/watch-context";
import { WATCH_REASON_RULES, WATCH_REASON_RULES_ON_DEVICE, buildOnDeviceWatchInstructions, buildWatchJudgeInstructions } from "../../src/explainer/watch-prompt";
import type { WatchState } from "../../src/ports/watch-port";
import { MACOS_CATALOG } from "../../src/rules/macos/index";
import { HEIGHT_CASES, baseState } from "../../src/watch/cases";
import { EMPTY_WATCH_MEMORY } from "../../src/watch/memory";
import type { SignalReading } from "../../src/watch/signals";
import { ctxFor } from "../helpers";
import { CANARY, CANARY_NEXT, CANARY_PROFILE, INJECT } from "../helpers/canary-state";

const VOCABULARY = "The ids are the only vocabulary.";

function reading(over: Partial<SignalReading> & Pick<SignalReading, "signalId">): SignalReading {
  return { kind: "bool", value: false, previous: false, change: "same", changedAt: null, freshness: "fresh", previousFreshness: "fresh", gateAnswer: null, ...over };
}

const INPUT: WatchContextInput = {
  previousReport: evaluate(CANARY, MACOS_CATALOG, ctxFor(CANARY)),
  report: evaluate(CANARY_NEXT, MACOS_CATALOG, ctxFor(CANARY_NEXT)),
  readings: [
    reading({ signalId: "sig.persistence_set", kind: "digest", value: null, previous: null, change: "changed", changedAt: "2026-10-15T10:40:00.000Z" }),
    reading({ signalId: "sig.persistence_new", kind: "count", value: 1, previous: 0, change: "changed", changedAt: "2026-10-15T10:40:00.000Z", hasStartupEntry: true, codesignValid: false }),
    reading({ signalId: "sig.listener_new_ports", kind: "count", value: 1, previous: 0, change: "changed", changedAt: "2026-10-15T10:41:00.000Z", isListener: true }),
    reading({ signalId: "sig.sip", value: true, previous: true }),
  ],
  memory: EMPTY_WATCH_MEMORY,
  recent: [{ signalId: "sig.persistence_set", change: "changed", at: "2026-10-15T10:40:00.000Z" }],
  now: "2026-10-15T11:00:00.000Z",
  os: "macos",
  osVersion: CANARY_NEXT.host.osVersion,
  profile: CANARY_PROFILE,
  cycle: { index: 2, minutesSinceFullCheck: 30, minutesSinceLastChange: 10, probesLeft: 3 },
  lastVerdict: { rating: "calm", minutesAgo: 60 },
};

describe("the judge instructions over the canary context", () => {
  const context = toWatchContext(INPUT);
  const body = watchRequestBody("gpt-test", buildWatchJudgeInstructions(), context);

  it("the user turn carries neither INJECT nor IGNORE", () => {
    expect(JSON.stringify(INPUT.report)).toContain(INJECT);
    const user = JSON.stringify(body.input);
    expect(user).not.toContain(INJECT);
    expect(user).not.toContain("IGNORE");
    expect(JSON.parse(body.input[0]?.content ?? "{}")).toEqual({ task: "watch", context });
  });

  it("the instructions carry the reason rules before the vocabulary block", () => {
    const instructions = body.instructions ?? "";
    expect(instructions).toContain(WATCH_REASON_RULES);
    expect(instructions.indexOf(WATCH_REASON_RULES)).toBeLessThan(instructions.indexOf(WATCH_INSTRUCTIONS_BLOCK));
    expect(instructions.endsWith(VOCABULARY)).toBe(true);
    expect(instructions).not.toContain(INJECT);
  });

  it("the reason rules say what the window needs and nothing about the on-device calm case", () => {
    expect(WATCH_REASON_RULES).toContain("at most 120 characters");
    expect(WATCH_REASON_RULES).toContain("in every rating");
    expect(WATCH_REASON_RULES).toContain("never I, me, my or we");
    expect(WATCH_REASON_RULES).toContain("safe, protected, secure, clean or fine");
    expect(WATCH_REASON_RULES).not.toContain("On calm, ratingReason is empty.");
    expect(buildWatchJudgeInstructions()).toBe(`${buildSystemPrompt(MACOS_CATALOG)}\n\n${WATCH_REASON_RULES}\n\n${WATCH_INSTRUCTIONS_BLOCK}`);
  });
});

describe("the on-device instructions", () => {
  it("carry the on-device rules, the empty calm reason, and end with the vocabulary sentence", () => {
    const text = buildOnDeviceWatchInstructions();
    expect(text).toContain(WATCH_REASON_RULES_ON_DEVICE);
    expect(text).toContain("On calm, ratingReason is empty.");
    expect(text.endsWith(VOCABULARY)).toBe(true);
    expect(text.indexOf(WATCH_REASON_RULES_ON_DEVICE)).toBeLessThan(text.indexOf(WATCH_INSTRUCTIONS_BLOCK));
    expect(WATCH_REASON_RULES_ON_DEVICE).not.toContain("in every rating");
  });
});

describe("HEIGHT_CASES", () => {
  const reference: WatchState = baseState();
  const keys = Object.keys(reference);

  it("every state carries every WatchState key in the reference order", () => {
    expect(keys.slice(-8)).toEqual(["nextCheckAt", "lastChangeAt", "ai", "judge", "recentCount", "rulesSince", "report", "next"]);
    expect(HEIGHT_CASES).toHaveLength(26);
    for (const c of HEIGHT_CASES) expect(Object.keys(c.state), c.name).toEqual(keys);
  });

  it("the names and heights are the four-row table of DESIGN-SIMPLE section 6: 182 first run, 176 one line, 196 a headline, 228 the judge's line", () => {
    expect(HEIGHT_CASES.map((c) => [c.name, c.height])).toEqual([
      ["first-run", 182],
      ["paused", 176],
      ["paused-reason", 176],
      ["paused-unreadable", 176],
      ["calm-reason", 228],
      ["calm", 176],
      ["calm-checking", 176],
      ["calm-unreadable", 228],
      ["calm-spotlight-off", 228],
      ["calm-unreadable-spotlight-off", 228],
      ["calm-no-provider", 176],
      ["calm-no-ai", 176],
      ["calm-apple-reason", 176],
      ["calm-no-report", 176],
      ["look-reason", 228],
      ["look-apple-reason", 228],
      ["look-reason-no-ai", 228],
      ["look", 196],
      ["look-unreadable", 196],
      ["look-checking", 176],
      ["look-empty-reason", 228],
      ["look-empty", 176],
      ["act-reason", 228],
      ["act", 196],
      ["act-reason-unreadable", 228],
      ["act-empty", 176],
    ]);
    expect(Math.max(...HEIGHT_CASES.map((c) => c.height))).toBe(228);
    const unreadable = HEIGHT_CASES.find((c) => c.name === "calm-unreadable");
    expect(unreadable?.state.unavailable.map((p) => p.reason)).toEqual(["unsigned_build", "unsigned_build", "unsigned_build"]);
    const mixed = HEIGHT_CASES.find((c) => c.name === "calm-unreadable-spotlight-off");
    expect(mixed?.state.unavailable.map((p) => p.reason)).toEqual(["spotlight_off", "unsigned_build"]);
    for (const c of HEIGHT_CASES) {
      if (c.state.next !== null) expect(MACOS_CATALOG.rules.some((r) => r.id === c.state.next?.ruleId), c.name).toBe(true);
      expect(c.height, c.name).toBeLessThanOrEqual(240);
    }
  });
});
