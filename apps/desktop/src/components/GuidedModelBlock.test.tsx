// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { AI_BADGES } from "../app/labels";
import { GuidedModelBlock } from "./GuidedModelBlock";

afterEach(cleanup);

describe("GuidedModelBlock", () => {
  it("draws div.guided-model with the class, the text as text nodes only, and the full badge; never a control", () => {
    const { container } = render(createElement(GuidedModelBlock, { text: "Your Mac goes out with you.\n\n<b>Not markup</b>", provider: "chatgpt", className: "guided-plan-brief" }));
    const block = container.querySelector("div.guided-model.guided-plan-brief");
    expect(block).not.toBeNull();
    const paragraphs = Array.from(block!.querySelectorAll(".model-text p")).map((p) => p.textContent);
    expect(paragraphs).toEqual(["Your Mac goes out with you.", "<b>Not markup</b>"]);
    expect(block!.querySelector("b")).toBeNull();
    expect(block!.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES.chatgpt);
    expect(block!.querySelector("button, a, input")).toBeNull();
    expect(block!.lastElementChild?.className).toBe("chat-badge");
  });

  it("names every provider in the badge", () => {
    for (const provider of ["apple", "chatgpt", "claude_plan", "claude", "ollama"] as const) {
      const { container } = render(createElement(GuidedModelBlock, { text: "A line.", provider, className: "daily-brief" }));
      expect(container.querySelector("p.chat-badge")?.textContent).toBe(AI_BADGES[provider]);
      cleanup();
    }
  });
});
