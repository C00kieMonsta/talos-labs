import { afterEach, expect, it, vi } from "vitest";
import { MACOS_CATALOG } from "@talos/core";
import type { SecurityBriefingInput } from "@talos/core";
import { DemoAiConnect } from "./demo-ai-connect";
import { DemoAppleExplainer, DemoExplainer } from "./demo-explainer";
import { DemoProviderExplainer } from "./demo-provider-explainer";

const input: SecurityBriefingInput = { observations: [
  { source: "settings", state: "attention", counts: { needsReview: 1, unknownChecks: 0 } },
  { source: "files", state: "current", counts: { pendingAlerts: 0, unretainedMatches: 0 } },
  { source: "software", state: "current", counts: { advisoryMatches: 0 } },
  { source: "watch", state: "off", counts: { observedChanges: null, unavailableProbes: null } },
] };

afterEach(() => vi.useRealTimers());

it("gives every demo provider a deterministic validated task without echoing private inputs", async () => {
  vi.useFakeTimers();
  window.__talosDemoCalls = [];
  const connect = new DemoAiConnect({ provider: "chatgpt", ai: "available" });
  const adapters = [
    new DemoAppleExplainer({ catalog: MACOS_CATALOG, availability: "available", chunkMs: 0 }),
    new DemoExplainer("claude", MACOS_CATALOG, null, 0),
    new DemoProviderExplainer("chatgpt", { catalog: MACOS_CATALOG, connect, chunkMs: 0 }),
  ];
  for (const adapter of adapters) {
    const pending = adapter.briefSecurity?.(input);
    const email = adapter.reviewEmail?.({ subject: "private", sender: "private", dateReceived: "private", body: "private" });
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toMatchObject({ ok: true, value: { summary: "Some checks need review. Coverage varies across these local observations.", sources: ["settings"] } });
    await expect(email).resolves.toMatchObject({ ok: true, value: { status: "insufficient_evidence", summary: "The demo does not assess this selected message.", evidence: [] } });
  }
  expect(window.__talosDemoCalls?.map(call => call.kind)).toEqual([
    "securityBriefing", "emailReview",
    "securityBriefing", "emailReview",
    "securityBriefing", "emailReview",
  ]);
  expect(JSON.stringify(window.__talosDemoCalls)).not.toContain("private");
  expect(window.__talosDemoCalls?.every(call => call.arg === undefined && call.prompt === undefined)).toBe(true);
});
