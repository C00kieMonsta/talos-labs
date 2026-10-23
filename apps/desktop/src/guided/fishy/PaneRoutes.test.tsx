import { describe, expect, it } from "vitest";
import { hasBannedGuidedWord } from "@talos/core";
import { FISHY_PANES } from "./copy";

// The screens' behaviour is pinned in src/guided/FishyFlow.test.tsx; this file checks the pane copy only.
describe("the fishy flow's pane copy", () => {
  it("covers all network connections and never asks recovery to weaken the firewall", () => {
    for (const text of Object.values(FISHY_PANES.disconnect)) {
      expect(text).toMatch(/other.*link.*network/i);
      expect(text).not.toMatch(/block all incoming/i);
    }
    for (const text of Object.values(FISHY_PANES.recover)) {
      expect(text).not.toMatch(/allow incoming|switch off.*incoming|turn off.*firewall/i);
    }
  });

  it("is plain: no banned or never word, no em-dash, and nothing about a password", () => {
    const texts = Object.values(FISHY_PANES).flatMap((group) => Object.values(group));
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(hasBannedGuidedWord(text), text).toBe(false);
      expect(text, text).not.toMatch(/\b(safe|fine|points|clean|secure|protected)\b/i);
      expect(text, text).not.toContain("—");
      expect(text, text).not.toMatch(/password|administrator/i);
    }
  });
});
