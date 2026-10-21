import { describe, expect, it } from "vitest";
import { connectLineShown } from "./ChatScreen";

/* DESIGN-TIERS 1.3: the ChatFoot connect line with no usable AI. */
describe("connectLineShown", () => {
  const offered = { chatgpt: true, claude_plan: true, apple: true };

  it("hides the line unlicensed on a Mac that cannot run Apple Intelligence", () => {
    expect(connectLineShown({ locked: true, offered: { ...offered, apple: false } }, null)).toBe(false);
    expect(connectLineShown({ locked: true, offered }, "device_not_eligible")).toBe(false);
  });

  it("keeps it licensed, and unlicensed where On this Mac can be picked", () => {
    expect(connectLineShown({ locked: false, offered: { ...offered, apple: false } }, "device_not_eligible")).toBe(true);
    expect(connectLineShown({ locked: true, offered }, "apple_intelligence_not_enabled")).toBe(true);
    expect(connectLineShown({ locked: true, offered: null }, null)).toBe(true);
  });
});
